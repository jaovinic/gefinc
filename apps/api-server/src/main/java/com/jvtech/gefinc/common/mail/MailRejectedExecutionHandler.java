package com.jvtech.gefinc.common.mail;

import java.util.concurrent.RejectedExecutionHandler;
import java.util.concurrent.ThreadPoolExecutor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Trata a rejeição do acionamento imediato pelo executor (fila cheia ou pool em encerramento) sem
 * afetar a resposta da API. Os pedidos de envio ficam persistidos em {@code email_outbox} e são
 * retomados pelo agendador; nunca loga a tarefa.
 */
public class MailRejectedExecutionHandler implements RejectedExecutionHandler {

  private static final Logger log = LoggerFactory.getLogger(MailRejectedExecutionHandler.class);

  private final MailMetrics metrics;

  public MailRejectedExecutionHandler(MailMetrics metrics) {
    this.metrics = metrics;
  }

  @Override
  public void rejectedExecution(Runnable task, ThreadPoolExecutor pool) {
    if (pool.isShutdown()) {
      metrics.dropped(MailMetrics.DropReason.SHUTDOWN);
      log.info(
          "Acionamento imediato de e-mail adiado: servidor em encerramento; envios pendentes"
              + " permanecem na fila persistente");
    } else {
      metrics.dropped(MailMetrics.DropReason.QUEUE_FULL);
      log.info(
          "Acionamento imediato de e-mail adiado: fila de envio cheia ({} aguardando); envios"
              + " pendentes serão retomados pelo agendador",
          pool.getQueue().size());
    }
  }
}
