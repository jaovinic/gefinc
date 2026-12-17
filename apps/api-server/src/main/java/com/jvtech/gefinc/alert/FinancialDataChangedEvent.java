package com.jvtech.gefinc.alert;

/** Evento publicado após mutações financeiras relevantes para reavaliação de alertas. */
public record FinancialDataChangedEvent(long userId) {

  /** Sem dados do usuário em logs (FR-003). */
  @Override
  public String toString() {
    return "FinancialDataChangedEvent[REDACTED]";
  }
}
