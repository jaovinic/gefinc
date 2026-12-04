package com.jvtech.gefinc.common.mail;

/**
 * Gatilho leve pós-commit indicando que há um pedido de redefinição de senha gravado em {@code
 * email_outbox}. Não carrega dados pessoais nem segredos; se o acionamento imediato se perder, o
 * agendador do {@link EmailOutboxWorker} retoma o envio.
 */
public record PasswordResetMailRequested() {}
