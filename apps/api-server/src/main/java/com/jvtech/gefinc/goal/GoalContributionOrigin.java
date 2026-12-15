package com.jvtech.gefinc.goal;

/** Quem originou a movimentação de meta. */
public enum GoalContributionOrigin {
  MANUAL,
  AUTOMATIC,
  /** Saldo informado na criação da meta. */
  INITIAL,
  /** Linha anterior à razão (só dados de teste ou desenvolvimento). */
  LEGACY
}
