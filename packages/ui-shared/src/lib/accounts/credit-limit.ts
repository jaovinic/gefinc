import type { Account, Money } from '@gefinc/core-models';
import { fromCents, toCents } from '@gefinc/utils';

export type CreditLimitStatus = 'OK' | 'WARNING' | 'EXCEEDED';

export interface CreditLimitSummary {
  readonly status: CreditLimitStatus;
  readonly creditLimit: Money;
  readonly usedLimit: Money;
  readonly availableLimit: Money;
  readonly exceededBy: Money | null;
  readonly usagePercent: number;
  readonly progressWidth: number;
  readonly exceeded: boolean;
}

export interface ProjectedCreditLimitAlert {
  readonly status: 'WARNING' | 'EXCEEDED';
  readonly creditLimit: Money;
  readonly availableBefore: Money;
  readonly availableAfter: Money;
  readonly projectedPercent: number;
}

const MONEY_PATTERN = /^-?\d+\.\d{2}$/;
const POSITIVE_MONEY_PATTERN = /^\d+\.\d{2}$/;

function safeCents(value: Money | null | undefined): bigint | null {
  if (!value || !MONEY_PATTERN.test(value)) {
    return null;
  }
  return toCents(value);
}

function usagePercentOf(usedCents: bigint, limitCents: bigint): number {
  const rawPct = Math.round((Number(usedCents) * 1000) / Number(limitCents)) / 10;
  return usedCents < limitCents && rawPct >= 100 ? 99.9 : rawPct;
}

function statusOf(usedCents: bigint, limitCents: bigint): CreditLimitStatus {
  if (usedCents > limitCents) {
    return 'EXCEEDED';
  }
  if (usedCents * 100n >= limitCents * 80n) {
    return 'WARNING';
  }
  return 'OK';
}

export function formatLimitPercent(usagePercent: number): string {
  return `${usagePercent.toFixed(1).replace('.', ',')}%`;
}

/**
 * Resume o uso do limite de crédito de um cartão.
 * Retorna `null` quando o cartão não possui limite configurado ou o valor não é positivo.
 */
export function creditLimitSummary(
  creditLimit: Money | null | undefined,
  usedLimit: Money | null | undefined,
  availableLimit?: Money | null | undefined,
): CreditLimitSummary | null {
  const limitCents = safeCents(creditLimit);
  if (limitCents === null || limitCents <= 0n || !creditLimit) {
    return null;
  }
  const parsedUsed = safeCents(usedLimit);
  const usedCents = parsedUsed !== null && parsedUsed > 0n ? parsedUsed : 0n;
  const parsedAvail = safeCents(availableLimit);
  const availCents = parsedAvail !== null ? parsedAvail : limitCents - usedCents;
  const exceeded = availCents < 0n;
  const usagePercent = usagePercentOf(usedCents, limitCents);
  const progressWidth = Math.min(100, Math.max(0, Math.round(usagePercent)));
  const status: CreditLimitStatus = exceeded ? 'EXCEEDED' : statusOf(usedCents, limitCents);

  return {
    status,
    creditLimit,
    usedLimit: fromCents(usedCents),
    availableLimit: fromCents(availCents),
    exceededBy: exceeded ? fromCents(-availCents) : null,
    usagePercent,
    progressWidth,
    exceeded,
  };
}

/**
 * Avalia se uma compra (à vista ou parcelada, pelo valor total) em cartão de crédito merece aviso
 * contextual não-bloqueante: aparece quando o uso projetado atinge >= 80% (`WARNING`) ou excede
 * o limite (`EXCEEDED`).
 */
export function projectCreditLimitAlert(
  account: Pick<Account, 'type' | 'creditLimit' | 'usedLimit' | 'availableLimit'> | null | undefined,
  purchaseTotal: Money | null | undefined,
): ProjectedCreditLimitAlert | null {
  if (!account || account.type !== 'CREDIT_CARD' || !account.creditLimit) {
    return null;
  }
  const limitCents = safeCents(account.creditLimit);
  if (limitCents === null || limitCents <= 0n) {
    return null;
  }
  const parsedUsed = safeCents(account.usedLimit);
  const usedCents = parsedUsed !== null && parsedUsed > 0n ? parsedUsed : 0n;
  const parsedAvail = safeCents(account.availableLimit);
  const availBefore = parsedAvail !== null ? parsedAvail : limitCents - usedCents;
  const rawPending = purchaseTotal && POSITIVE_MONEY_PATTERN.test(purchaseTotal) ? toCents(purchaseTotal) : 0n;
  const pendingCents = rawPending > 0n ? rawPending : 0n;
  const projectedUsed = usedCents + pendingCents;
  const availAfter = limitCents - projectedUsed;
  const status = statusOf(projectedUsed, limitCents);
  if (status === 'OK') {
    return null;
  }
  return {
    status,
    creditLimit: account.creditLimit,
    availableBefore: fromCents(availBefore),
    availableAfter: fromCents(availAfter),
    projectedPercent: usagePercentOf(projectedUsed, limitCents),
  };
}
