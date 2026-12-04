package com.jvtech.gefinc.common.mail;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Parâmetros da fila persistente ({@code email_outbox}) de e-mails transacionais.
 *
 * @param pollInterval intervalo entre verificações periódicas da tabela de outbox.
 * @param batchSize quantidade máxima de linhas reivindicadas por ciclo.
 * @param maxAttempts número máximo de tentativas antes de encerrar como falha definitiva.
 * @param baseBackoff espera base após a primeira falha transitória (dobra a cada tentativa).
 * @param maxBackoff teto de espera entre tentativas.
 * @param lease duração do arrendamento (lock) enquanto um worker tenta enviar a linha.
 * @param maxAge idade máxima de um pedido na fila antes de ser descartado como expirado.
 */
@ConfigurationProperties(prefix = "app.mail.outbox")
public record EmailOutboxProperties(
    @DefaultValue("5s") Duration pollInterval,
    @DefaultValue("10") int batchSize,
    @DefaultValue("5") int maxAttempts,
    @DefaultValue("30s") Duration baseBackoff,
    @DefaultValue("15m") Duration maxBackoff,
    @DefaultValue("60s") Duration lease,
    @DefaultValue("30m") Duration maxAge) {

  public static EmailOutboxProperties defaults() {
    return new EmailOutboxProperties(
        Duration.ofSeconds(5),
        10,
        5,
        Duration.ofSeconds(30),
        Duration.ofMinutes(15),
        Duration.ofSeconds(60),
        Duration.ofMinutes(30));
  }
}
