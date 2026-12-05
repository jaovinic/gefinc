package com.jvtech.gefinc.common.mail;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.auth.PasswordResetService;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import jakarta.mail.internet.MimeMessage;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.eclipse.angus.mail.smtp.SMTPSendFailedException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class EmailOutboxIT extends IntegrationTestBase {

  private static final String EMAIL = "ana@example.com";

  @MockitoSpyBean private JavaMailSenderImpl sender;
  @Autowired private PasswordResetService passwordResetService;
  @Autowired private EmailOutboxRepository outboxRepository;
  @Autowired private PlatformTransactionManager transactionManager;
  @Autowired private ThreadPoolTaskExecutor mailExecutor;

  private long userId;

  @BeforeEach
  void initUser() throws Exception {
    new TestUsers(mockMvc, objectMapper).registerAndLogin(EMAIL);
    userId = jdbc.queryForObject("SELECT id FROM users WHERE email = ?", Long.class, EMAIL);
  }

  private void insertPendingRow(Instant createdAt, Instant expiresAt, Instant nextAttemptAt) {
    jdbc.update(
        """
        INSERT INTO email_outbox (kind, user_id, created_at, expires_at, attempts, next_attempt_at)
        VALUES ('PASSWORD_RESET', ?, ?, ?, 0, ?)
        """,
        userId,
        Timestamp.from(createdAt),
        Timestamp.from(expiresAt),
        Timestamp.from(nextAttemptAt));
  }

  @Test
  void requestGravaOutboxNaMesmaTransacaoRollbackNaoGravaEContaInexistenteResponde202Identico()
      throws Exception {
    // 1. Rollback não grava linha no outbox.
    new TransactionTemplate(transactionManager)
        .executeWithoutResult(
            status -> {
              passwordResetService.request(EMAIL);
              assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class))
                  .isEqualTo(1);
              status.setRollbackOnly();
            });
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(GREEN_MAIL.getReceivedMessages()).isEmpty();

    // 2. Conta inexistente responde 202 idêntico e não grava outbox.
    String missingBody =
        mockMvc
            .perform(
                post("/auth/password-reset/request")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        objectMapper.writeValueAsString(Map.of("email", "nao-existe@example.com"))))
            .andExpect(status().isAccepted())
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();

    // 3. Conta existente responde 202 com mesmo corpo e entrega via outbox.
    String existingBody =
        mockMvc
            .perform(
                post("/auth/password-reset/request")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(Map.of("email", EMAIL))))
            .andExpect(status().isAccepted())
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertThat(existingBody).isEqualTo(missingBody);

    awaitPendingMails();
    assertThat(GREEN_MAIL.waitForIncomingEmail(5000, 1)).isTrue();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_deliveries", Integer.class))
        .isEqualTo(1);
  }

  @Test
  void linhaPendenteNoBancoSimulandoReinicioEhEntreguePeloWorker() throws Exception {
    Instant now = clock.instant();
    insertPendingRow(now.minusSeconds(10), now.plus(Duration.ofMinutes(30)), now.minusSeconds(10));

    int claimed = emailOutboxWorker.drainOnce();

    assertThat(claimed).isEqualTo(1);
    assertThat(GREEN_MAIL.waitForIncomingEmail(5000, 1)).isTrue();
    MimeMessage received = GREEN_MAIL.getReceivedMessages()[0];
    assertThat(received.getAllRecipients()[0].toString()).isEqualTo(EMAIL);
    assertThat(String.valueOf(received.getContent())).contains("/reset-password?token=");
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();

    Map<String, Object> delivery = jdbc.queryForMap("SELECT * FROM email_deliveries");
    assertThat(delivery)
        .containsEntry("kind", "PASSWORD_RESET")
        .containsEntry("status", "SENT")
        .containsEntry("attempts", 1);
  }

  @Test
  void executorSaturadoNaoPerdeOEmailEOAgendadorEntrega() throws Exception {
    int workers = mailExecutor.getMaxPoolSize();
    CountDownLatch started = new CountDownLatch(workers);
    CountDownLatch release = new CountDownLatch(1);
    Runnable block =
        () -> {
          try {
            release.await(15, TimeUnit.SECONDS);
          } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
          }
        };

    try {
      // 1. Ocupa deterministicamente todas as threads do pool e aguarda iniciarem.
      for (int i = 0; i < workers; i++) {
        mailExecutor.execute(
            () -> {
              started.countDown();
              block.run();
            });
      }
      assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();

      // 2. Preenche todas as vagas restantes da fila antes de medir droppedBefore.
      int queueSlots = mailExecutor.getThreadPoolExecutor().getQueue().remainingCapacity();
      for (int i = 0; i < queueSlots; i++) {
        mailExecutor.execute(block);
      }

      double droppedBefore = counter(MailMetrics.DROPPED, "reason", "queue_full");

      mockMvc
          .perform(
              post("/auth/password-reset/request")
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(objectMapper.writeValueAsString(Map.of("email", EMAIL))))
          .andExpect(status().isAccepted());

      assertThat(counter(MailMetrics.DROPPED, "reason", "queue_full")).isEqualTo(droppedBefore + 1);
      assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class))
          .isEqualTo(1);
      assertThat(GREEN_MAIL.getReceivedMessages()).isEmpty();
    } finally {
      release.countDown();
    }

    // O poller / worker drena a linha que ficou persistida no banco.
    assertThat(emailOutboxWorker.drainOnce()).isEqualTo(1);
    assertThat(GREEN_MAIL.waitForIncomingEmail(5000, 1)).isTrue();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_deliveries", Integer.class))
        .isEqualTo(1);
  }

  @Test
  void falhaTransitoriaReagendaComBackoffAteMaxAttemptsDepoisGravaFailed() {
    doThrow(new MailSendException("servidor indisponivel"))
        .when(sender)
        .send(any(SimpleMailMessage.class));
    double retriedBefore = counter(MailMetrics.OUTBOX_RETRIED, "reason", "transient_exhausted");
    double failedBefore = counter(MailMetrics.FAILED, "reason", "retries_exhausted");

    Instant now = clock.instant();
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);

    // Tentativas 1..4 reagendam com backoff crescente.
    for (int attempt = 1; attempt <= 4; attempt++) {
      assertThat(emailOutboxWorker.drainOnce()).isEqualTo(1);
      Map<String, Object> row =
          jdbc.queryForMap(
              "SELECT attempts, last_failure, locked_until, next_attempt_at FROM email_outbox");
      assertThat(row)
          .containsEntry("attempts", attempt)
          .containsEntry("last_failure", "TRANSIENT_EXHAUSTED");
      assertThat(row.get("locked_until")).isNull();
      assertThat(jdbc.queryForObject("SELECT count(*) FROM email_deliveries", Integer.class))
          .isZero();

      // Antes do backoff vencer, o worker não reivindica novamente.
      assertThat(emailOutboxWorker.drainOnce()).isZero();
      clock.advance(Duration.ofMinutes(5));
    }

    // 5ª tentativa (max-attempts): apaga a linha, grava 1 FAILED e conta retries_exhausted.
    assertThat(emailOutboxWorker.drainOnce()).isEqualTo(1);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(counter(MailMetrics.OUTBOX_RETRIED, "reason", "transient_exhausted") - retriedBefore)
        .isEqualTo(4);
    assertThat(counter(MailMetrics.FAILED, "reason", "retries_exhausted") - failedBefore)
        .isEqualTo(1);

    Map<String, Object> delivery = jdbc.queryForMap("SELECT * FROM email_deliveries");
    assertThat(delivery)
        .containsEntry("status", "FAILED")
        .containsEntry("failure_reason", "TRANSIENT_EXHAUSTED")
        .containsEntry("attempts", 5);
  }

  @Test
  void falhaPermanenteEDeAutenticacaoNaoSaoReTentadasEContamEmFailed() {
    double authBefore = counter(MailMetrics.FAILED, "reason", "authentication");
    double permBefore = counter(MailMetrics.FAILED, "reason", "permanent_rejection");

    // 1. Autenticação
    doThrow(new MailAuthenticationException("chave invalida"))
        .when(sender)
        .send(any(SimpleMailMessage.class));
    Instant now = clock.instant();
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);
    assertThat(emailOutboxWorker.drainOnce()).isEqualTo(1);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(counter(MailMetrics.FAILED, "reason", "authentication") - authBefore).isEqualTo(1);

    // 2. Rejeição permanente 5xx
    SMTPSendFailedException cause =
        new SMTPSendFailedException("DATA", 550, "mailbox unavailable", null, null, null, null);
    doThrow(new MailSendException("rejeitado", cause))
        .when(sender)
        .send(any(SimpleMailMessage.class));
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);
    assertThat(emailOutboxWorker.drainOnce()).isEqualTo(1);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(counter(MailMetrics.FAILED, "reason", "permanent_rejection") - permBefore)
        .isEqualTo(1);

    verify(sender, times(2)).send(any(SimpleMailMessage.class));
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_deliveries", Integer.class))
        .isEqualTo(2);
  }

  @Test
  void concorrenciaNaoEnviaDuplicadoDentroDoLeaseELeaseVencidoPermiteRetomar() throws Exception {
    CountDownLatch inFlight = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    AtomicInteger calls = new AtomicInteger();
    doAnswer(
            invocation -> {
              if (calls.incrementAndGet() == 1) {
                inFlight.countDown();
                release.await(10, TimeUnit.SECONDS);
              }
              return null;
            })
        .when(sender)
        .send(any(SimpleMailMessage.class));

    Instant now = clock.instant();
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);

    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      Future<Integer> first = pool.submit(() -> emailOutboxWorker.drainOnce());
      assertThat(inFlight.await(5, TimeUnit.SECONDS)).isTrue();

      // Segunda chamada concorrente dentro do lease não reivindica a mesma linha.
      Future<Integer> second = pool.submit(() -> emailOutboxWorker.drainOnce());
      assertThat(second.get(5, TimeUnit.SECONDS)).isZero();

      release.countDown();
      assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }
    assertThat(calls).hasValue(1);

    // Lease vencido (ex.: worker travou/caiu): ao avançar o relógio além de 60s, outro ciclo
    // retoma.
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);
    jdbc.update(
        "UPDATE email_outbox SET locked_until = ?, attempts = 1",
        Timestamp.from(now.plusSeconds(60)));
    assertThat(emailOutboxWorker.drainOnce()).isZero();

    clock.advance(Duration.ofSeconds(61));
    assertThat(emailOutboxWorker.drainOnce()).isEqualTo(1);
    assertThat(calls).hasValue(2);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
  }

  @Test
  void rescheduleIgnoraLinhaQuandoLeaseFoiAssumidoPorOutroWorker() throws Exception {
    CountDownLatch inFlight = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    doAnswer(
            invocation -> {
              inFlight.countDown();
              release.await(10, TimeUnit.SECONDS);
              throw new MailSendException("falha transitória após lease expirar");
            })
        .when(sender)
        .send(any(SimpleMailMessage.class));

    Instant now = clock.instant();
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);

    ExecutorService pool = Executors.newSingleThreadExecutor();
    Instant secondWorkerLease = now.plusSeconds(180);
    try {
      Future<Integer> slowWorker = pool.submit(() -> emailOutboxWorker.drainOnce());
      assertThat(inFlight.await(5, TimeUnit.SECONDS)).isTrue();

      // Simula o segundo worker assumindo a linha depois de o lease original vencer.
      jdbc.update(
          "UPDATE email_outbox SET locked_until = ?, attempts = 2",
          Timestamp.from(secondWorkerLease));

      release.countDown();
      assertThat(slowWorker.get(5, TimeUnit.SECONDS)).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }

    // O reschedule atrasado do primeiro worker não pode zerar o locked_until do segundo worker.
    Map<String, Object> row =
        jdbc.queryForMap("SELECT locked_until, attempts, last_failure FROM email_outbox");
    assertThat(((Timestamp) row.get("locked_until")).toInstant()).isEqualTo(secondWorkerLease);
    assertThat(row).containsEntry("attempts", 2);
    assertThat(row.get("last_failure")).isNull();
  }

  @Test
  void novoPedidoDuranteEnvioEmVooNaoEhApagadoPeloWorkerAnteriorEEhEntregue() throws Exception {
    CountDownLatch inFlight = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    AtomicInteger calls = new AtomicInteger();
    doAnswer(
            invocation -> {
              if (calls.incrementAndGet() == 1) {
                inFlight.countDown();
                release.await(10, TimeUnit.SECONDS);
              }
              return invocation.callRealMethod();
            })
        .when(sender)
        .send(any(SimpleMailMessage.class));

    Instant now = clock.instant();
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);

    ExecutorService pool = Executors.newSingleThreadExecutor();
    try {
      Future<Integer> firstWorker = pool.submit(() -> emailOutboxWorker.drainOnce());
      assertThat(inFlight.await(5, TimeUnit.SECONDS)).isTrue();

      // Chega um segundo pedido para o mesmo (user_id, kind) enquanto o 1º ainda está no SMTP.
      new TransactionTemplate(transactionManager)
          .executeWithoutResult(
              status ->
                  outboxRepository.enqueue(
                      MailKind.PASSWORD_RESET.name(),
                      userId,
                      now.plusSeconds(1),
                      now.plus(Duration.ofMinutes(30))));

      release.countDown();
      assertThat(firstWorker.get(5, TimeUnit.SECONDS)).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }

    // O 1º worker não apagou o novo pedido (locked_until foi zerado pelo enqueue).
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class))
        .isEqualTo(1);

    // Próximo ciclo envia o 2º e-mail.
    clock.advance(Duration.ofSeconds(2));
    assertThat(emailOutboxWorker.drainOnce()).isEqualTo(1);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(GREEN_MAIL.waitForIncomingEmail(5000, 2)).isTrue();
    assertThat(GREEN_MAIL.getReceivedMessages()).hasSize(2);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_deliveries", Integer.class))
        .isEqualTo(2);
  }

  @Test
  void linhaExpiradaOuDeUsuarioExcluidoEhRemovidaSemEnviar() {
    double expiredBefore = counter(MailMetrics.OUTBOX_EXPIRED);
    Instant now = clock.instant();

    // 1. Linha expirada inclusive com next_attempt_at no futuro é removida por deleteExpired.
    insertPendingRow(
        now.minus(Duration.ofMinutes(40)), now.minusSeconds(1), now.plus(Duration.ofMinutes(10)));
    assertThat(emailOutboxWorker.drainOnce()).isZero();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(counter(MailMetrics.OUTBOX_EXPIRED) - expiredBefore).isEqualTo(1);
    assertThat(GREEN_MAIL.getReceivedMessages()).isEmpty();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_deliveries", Integer.class))
        .isZero();

    // 2. Exclusão do usuário remove a linha pendente em cascata (ON DELETE CASCADE)
    insertPendingRow(now, now.plus(Duration.ofMinutes(30)), now);
    jdbc.update("DELETE FROM users WHERE id = ?", userId);
    assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox", Integer.class)).isZero();
    assertThat(emailOutboxWorker.drainOnce()).isZero();
    assertThat(GREEN_MAIL.getReceivedMessages()).isEmpty();
  }
}
