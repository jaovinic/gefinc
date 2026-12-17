package com.jvtech.gefinc.common.error;

/** Limite de solicitações excedido; vira {@code 429} com o cabeçalho {@code Retry-After}. */
public class TooManyRequestsException extends ApiException {

  private final long retryAfterSeconds;

  public TooManyRequestsException(String detail, long retryAfterSeconds) {
    this(ErrorCode.TOO_MANY_REQUESTS, detail, retryAfterSeconds);
  }

  /** Recusa com código próprio, para o cliente distinguir o motivo. */
  public TooManyRequestsException(ErrorCode code, String detail, long retryAfterSeconds) {
    super(code, detail);
    this.retryAfterSeconds = retryAfterSeconds;
  }

  public long retryAfterSeconds() {
    return retryAfterSeconds;
  }
}
