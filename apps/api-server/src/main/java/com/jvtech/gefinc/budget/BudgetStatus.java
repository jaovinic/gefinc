package com.jvtech.gefinc.budget;

/**
 * Faixa de alerta do orçamento mensal: Normal (< 80%), Atenção (80%–99%) ou Estourado (>= 100%).
 */
public enum BudgetStatus {
  OK,
  WARNING,
  EXCEEDED
}
