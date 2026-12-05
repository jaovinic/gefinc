package com.jvtech.gefinc.common.mail;

import com.jvtech.gefinc.auth.PasswordResetService;
import com.jvtech.gefinc.user.User;
import com.jvtech.gefinc.user.UserRepository;
import jakarta.annotation.PreDestroy;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.DoubleSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Consumidor da fila persistente ({@code email_outbox}). Reivindica lotes em transação curta com
 * {@code FOR UPDATE SKIP LOCKED}, gera o token de redefinição no momento do envio (sem guardar
 * segredos na fila), envia fora de transação e aplica backoff exponencial em falhas transitórias.
 *
 * <p>Implementa {@link SmartLifecycle} para parar de reivindicar novos itens assim que o servidor
 * entra em encerramento, deixando o lote em andamento terminar dentro do período de graça.
 */
@Component
public class EmailOutboxWorker implements SmartLifecycle {

  private static final Logger log = LoggerFactory.getLogger(EmailOutboxWorker.class);
  private static final double JITTER_RATIO = 0.1;

  private final EmailOutboxRepository outbox;
  private final UserRepository users;
  private final PasswordResetService passwordResetService;
  private final MailService mailService;
  private final MailMetrics metrics;
  private final EmailOutboxProperties properties;
  private final Clock clock;
  private final TransactionOperations transaction;
  private final DoubleSupplier jitter;
  private final AtomicBoolean running = new AtomicBoolean(true);

  @Autowired
  public EmailOutboxWorker(
      EmailOutboxRepository outbox,
      UserRepository users,
      PasswordResetService passwordResetService,
      MailService mailService,
      MailMetrics metrics,
      EmailOutboxProperties properties,
      Clock clock,
      PlatformTransactionManager transactionManager) {
    this(
        outbox,
        users,
        passwordResetService,
        mailService,
        metrics,
        properties,
        clock,
        new TransactionTemplate(transactionManager),
        () -> ThreadLocalRandom.current().nextDouble());
  }

  EmailOutboxWorker(
      EmailOutboxRepository outbox,
      UserRepository users,
      PasswordResetService passwordResetService,
      MailService mailService,
      MailMetrics metrics,
      EmailOutboxProperties properties,
      Clock clock,
      TransactionOperations transaction,
      DoubleSupplier jitter) {
    this.outbox = outbox;
    this.users = users;
    this.passwordResetService = passwordResetService;
    this.mailService = mailService;
    this.metrics = metrics;
    this.properties = properties;
    this.clock = clock;
    this.transaction = transaction;
    this.jitter = jitter;
  }

  @Scheduled(fixedDelayString = "${app.mail.outbox.poll-interval:5s}")
  public void poll() {
    while (running.get()) {
      int claimed = drainOnce();
      if (claimed < properties.batchSize()) {
        break;
      }
    }
  }

  /**
   * Reivindica e processa até {@code batch-size} itens prontos. Pode ser chamado diretamente pelo
   * listener pós-commit ou pelos testes.
   *
   * @return quantidade de itens reivindicados neste ciclo.
   */
  public int drainOnce() {
    if (!running.get()) {
      return 0;
    }
    Instant now = clock.instant();
    purgeExpired(now);
    Instant lease = now.plus(properties.lease());
    List<EmailOutbox> batch =
        transaction.execute(status -> outbox.claimBatch(now, lease, properties.batchSize()));
    if (batch == null || batch.isEmpty()) {
      return 0;
    }
    for (EmailOutbox item : batch) {
      try {
        process(item);
      } catch (RuntimeException e) {
        // Sem mensagem da exceção: nunca vaza destinatário ou token; uma linha nunca derruba o
        // lote.
        log.error(
            "Falha inesperada ao processar item {} do outbox: {}",
            item.getId(),
            e.getClass().getSimpleName());
      }
    }
    return batch.size();
  }

  private void process(EmailOutbox item) {
    Instant now = clock.instant();
    if (!now.isBefore(item.getExpiresAt())) {
      deleteRow(item.getId(), item.getLockedUntil());
      metrics.outboxExpired();
      log.info(
          "Item de outbox {} expirado sem envio após {} tentativa(s)",
          item.getKind(),
          item.getAttempts());
      return;
    }

    Optional<OutgoingMail> prepared = prepareMail(item);
    if (prepared.isEmpty()) {
      return;
    }
    OutgoingMail mail = prepared.get();

    // Envio SMTP fora de qualquer transação de banco.
    MailOutcome attempt = mailService.send(mail, DeliveryMode.ATTEMPT);
    if (attempt.sent()) {
      deleteRow(item.getId(), item.getLockedUntil());
      mailService.notifyDelivery(mail, MailOutcome.sent(item.getAttempts()));
      return;
    }

    MailFailureReason reason =
        attempt.reason() != null ? attempt.reason() : MailFailureReason.OTHER;
    if (isPermanent(reason) || item.getAttempts() >= properties.maxAttempts()) {
      deleteRow(item.getId(), item.getLockedUntil());
      metrics.failed(toMetricReason(reason));
      log.error(
          "Falha ao enviar e-mail {} após {} tentativa(s): motivo={}",
          item.getKind(),
          item.getAttempts(),
          reason);
      mailService.notifyDelivery(mail, MailOutcome.failed(reason, item.getAttempts()));
      return;
    }

    Instant nextAttemptAt = clock.instant().plus(computeBackoff(item.getAttempts()));
    rescheduleRow(item.getId(), item.getLockedUntil(), nextAttemptAt, reason);
    metrics.outboxRetried(reason);
    log.warn(
        "Falha transitória ao enviar e-mail {} (tentativa {}/{}): motivo={}",
        item.getKind(),
        item.getAttempts(),
        properties.maxAttempts(),
        reason);
  }

  private Optional<OutgoingMail> prepareMail(EmailOutbox item) {
    return transaction.execute(
        status -> {
          Optional<User> user = users.findById(item.getUserId());
          if (user.isEmpty()) {
            outbox.deleteByIdAndLease(item.getId(), item.getLockedUntil());
            metrics.outboxExpired();
            log.info("Item de outbox {} descartado: usuário não existe mais", item.getKind());
            return Optional.empty();
          }
          if (item.getKind() == MailKind.PASSWORD_RESET) {
            return Optional.of(passwordResetService.prepareResetMail(user.get()));
          }
          throw new IllegalStateException("Tipo de outbox não suportado: " + item.getKind());
        });
  }

  private void purgeExpired(Instant now) {
    Integer removed = transaction.execute(status -> outbox.deleteExpired(now));
    if (removed != null && removed > 0) {
      for (int i = 0; i < removed; i++) {
        metrics.outboxExpired();
      }
      log.info("{} item(ns) expirado(s) removido(s) da fila persistente", removed);
    }
  }

  private void deleteRow(long id, Instant expectedLease) {
    Integer deleted = transaction.execute(status -> outbox.deleteByIdAndLease(id, expectedLease));
    if (deleted == null || deleted == 0) {
      log.info(
          "Remoção do item {} ignorada: arrendamento já substituído por novo pedido ou outro"
              + " worker",
          id);
    }
  }

  private void rescheduleRow(
      long id, Instant expectedLease, Instant nextAttemptAt, MailFailureReason reason) {
    Integer updated =
        transaction.execute(
            status -> outbox.reschedule(id, expectedLease, nextAttemptAt, reason.name()));
    if (updated == null || updated == 0) {
      log.info(
          "Reagendamento do item {} ignorado: arrendamento já expirado ou assumido por outro"
              + " worker",
          id);
    }
  }

  Duration computeBackoff(int attempts) {
    long baseMillis = Math.max(1L, properties.baseBackoff().toMillis());
    long maxMillis = Math.max(baseMillis, properties.maxBackoff().toMillis());
    int shift = Math.min(Math.max(0, attempts - 1), 30);
    long multiplied;
    try {
      multiplied = Math.multiplyExact(baseMillis, 1L << shift);
    } catch (ArithmeticException overflow) {
      multiplied = maxMillis;
    }
    long capped = Math.min(multiplied, maxMillis);
    double factor = Math.max(0.0, Math.min(1.0, jitter.getAsDouble()));
    long jitterMillis = (long) (capped * JITTER_RATIO * factor);
    return Duration.ofMillis(capped + jitterMillis);
  }

  private static boolean isPermanent(MailFailureReason reason) {
    return reason == MailFailureReason.AUTHENTICATION
        || reason == MailFailureReason.PERMANENT_REJECTION
        || reason == MailFailureReason.NOT_CONFIGURED
        || reason == MailFailureReason.OTHER;
  }

  private static MailMetrics.FailureReason toMetricReason(MailFailureReason reason) {
    return switch (reason) {
      case AUTHENTICATION -> MailMetrics.FailureReason.AUTHENTICATION;
      case PERMANENT_REJECTION -> MailMetrics.FailureReason.PERMANENT_REJECTION;
      case TRANSIENT_EXHAUSTED, TIMEOUT -> MailMetrics.FailureReason.RETRIES_EXHAUSTED;
      case NOT_CONFIGURED, OTHER -> MailMetrics.FailureReason.OTHER;
    };
  }

  @Override
  public void start() {
    running.set(true);
  }

  @Override
  @PreDestroy
  public void stop() {
    running.set(false);
  }

  @Override
  public boolean isRunning() {
    return running.get();
  }

  @Override
  public int getPhase() {
    return Integer.MAX_VALUE;
  }
}
