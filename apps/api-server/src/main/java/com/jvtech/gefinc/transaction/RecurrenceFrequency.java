package com.jvtech.gefinc.transaction;

/** De quanto em quanto tempo um lançamento fixo se repete. */
public enum RecurrenceFrequency {
  WEEKLY,
  BIWEEKLY,
  MONTHLY,
  QUARTERLY,
  SEMIANNUAL,
  ANNUAL;

  /** Semanal e quinzenal têm mais de uma ocorrência no mesmo mês. */
  boolean repeatsMonth() {
    return this == WEEKLY || this == BIWEEKLY;
  }
}
