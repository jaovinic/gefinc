package com.jvtech.gefinc.common.mail;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Gatilho leve pós-commit que acorda o {@link EmailOutboxWorker} no executor dedicado para manter
 * baixa latência no envio de redefinição de senha. Se o acionamento for rejeitado ou o processo
 * reiniciar, o agendador periódico do worker retoma a linha persistida em {@code email_outbox}.
 */
@Component
public class PasswordResetMailListener {

  private static final Logger log = LoggerFactory.getLogger(PasswordResetMailListener.class);

  private final EmailOutboxWorker worker;

  public PasswordResetMailListener(EmailOutboxWorker worker) {
    this.worker = worker;
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
  public void on(PasswordResetMailRequested event) {
    try {
      worker.drainOnce();
    } catch (RuntimeException e) {
      // Sem a mensagem da exceção: nunca vaza destinatário ou link.
      log.error(
          "Falha inesperada ao acionar fila de e-mail de redefinição de senha: {}",
          e.getClass().getSimpleName());
    }
  }
}
