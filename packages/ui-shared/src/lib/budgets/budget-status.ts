import type { BudgetStatus, CategoryBudgetItem, Money } from '@gefinc/core-models';
import { fromCents, toCents } from '@gefinc/utils';

export function budgetStatusLabel(status: BudgetStatus): string {
  switch (status) {
    case 'EXCEEDED':
      return 'Estourado';
    case 'WARNING':
      return 'Atenção';
    default:
      return 'Normal';
  }
}

/** Largura da barra de progresso (0 a 100%) para renderização visual. */
export function budgetProgressWidth(usagePercent: number): number {
  if (!Number.isFinite(usagePercent) || usagePercent <= 0) {
    return 0;
  }
  return Math.min(100, Math.round(usagePercent));
}

export function formatUsagePercent(usagePercent: number): string {
  return `${usagePercent.toFixed(1).replace('.', ',')}%`;
}

export interface ProjectedBudgetAlert {
  readonly status: 'WARNING' | 'EXCEEDED';
  readonly remainingBefore: Money;
  readonly remainingAfter: Money;
  readonly projectedPercent: number;
  readonly limitAmount: Money;
}

/**
 * Avalia se um orçamento de categoria merece aviso discreto durante o lançamento.
 * Mostra alerta quando o orçamento já está em Atenção/Estourado ou quando o valor sendo lançado
 * leva o consumo para >= 80% ou >= 100%.
 */
export function projectBudgetAlert(
  item: CategoryBudgetItem | null | undefined,
  pendingAmount: Money | null | undefined,
): ProjectedBudgetAlert | null {
  if (!item) {
    return null;
  }
  const limitCents = toCents(item.limitAmount);
  if (limitCents <= 0n) {
    return null;
  }
  const spentCents = toCents(item.spentAmount);
  const rawPending = pendingAmount && /^\d+\.\d{2}$/.test(pendingAmount) ? toCents(pendingAmount) : 0n;
  const pendingCents = rawPending > 0n ? rawPending : 0n;
  const projectedSpent = spentCents + pendingCents;
  const rawPct = Math.round((Number(projectedSpent) * 1000) / Number(limitCents)) / 10;
  const projectedPercent = projectedSpent < limitCents && rawPct >= 100 ? 99.9 : rawPct;

  let status: BudgetStatus;
  if (projectedSpent >= limitCents) {
    status = 'EXCEEDED';
  } else if (projectedSpent * 100n >= limitCents * 80n) {
    status = 'WARNING';
  } else {
    status = 'OK';
  }

  if (status === 'OK') {
    return null;
  }

  return {
    status,
    remainingBefore: fromCents(limitCents - spentCents),
    remainingAfter: fromCents(limitCents - projectedSpent),
    projectedPercent,
    limitAmount: item.limitAmount,
  };
}
