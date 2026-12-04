package com.jvtech.gefinc.common.mail;

/**
 * Política de tentativas: {@code SYNC_ONCE} faz uma única tentativa (usada quando uma pessoa espera
 * a resposta); {@code WITH_RETRY} re-tenta falhas transitórias conforme a configuração; {@code
 * ATTEMPT} faz uma única tentativa sem efeitos colaterais (não notifica ouvintes nem incrementa
 * métricas de falha final), delegando a decisão de re-tentativa ao {@link EmailOutboxWorker}.
 */
public enum DeliveryMode {
  SYNC_ONCE,
  WITH_RETRY,
  ATTEMPT
}
