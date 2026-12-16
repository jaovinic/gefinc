package com.jvtech.gefinc.goal;

/** O que aconteceu na ocorrência de um dia. */
public enum GoalScheduleResult {
  /** Aportado. É final: o dia não é debitado de novo, mesmo com o aporte excluído depois. */
  EXECUTED,
  /** Sem saldo por enquanto; a tentativa seguinte do mesmo dia pode virar {@link #EXECUTED}. */
  INSUFFICIENT_BALANCE
}
