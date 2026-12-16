import { fromCents, toCents } from './money';

export interface SplitSliceRef {
  categoryId: number;
  amount: string;
}

/**
 * Rateio proporcional determinístico em centavos (`bigint`), com a mesma regra exata do backend
 * (`TransactionSplitCalculator`): piso mínimo de R$ 0,01 por fatia e resíduo determinístico na
 * primeira fatia.
 */
export function allocateSplits(weights: readonly string[], targetAmount: string): string[] {
  if (weights.length < 2) {
    throw new Error('Informe pelo menos 2 fatias para a divisão.');
  }
  const n = weights.length;
  const targetCents = toCents(targetAmount);
  if (targetCents < BigInt(n)) {
    throw new Error('O valor alvo é menor que o mínimo de R$ 0,01 por fatia.');
  }

  const weightCents = weights.map((w) => {
    const c = toCents(w);
    if (c < 1n) {
      throw new Error('Cada fatia deve ter valor mínimo de R$ 0,01.');
    }
    return c;
  });
  const totalWeight = weightCents.reduce((acc, c) => acc + c, 0n);

  let sum = 0n;
  const allocated = weightCents.map((w) => {
    let share = (targetCents * w) / totalWeight;
    if (share < 1n) {
      share = 1n;
    }
    sum += share;
    return share;
  });

  const diff = targetCents - sum;
  if (diff > 0n) {
    allocated[0] += diff;
  } else if (diff < 0n) {
    let deficit = -diff;
    for (let i = 0; i < n && deficit > 0n; i++) {
      const available = allocated[i] - 1n;
      if (available > 0n) {
        const take = available < deficit ? available : deficit;
        allocated[i] -= take;
        deficit -= take;
      }
    }
  }

  return allocated.map(fromCents);
}

/** Rateia as fatias do valor total proporcionalmente por cada parcela. */
export function distributeSplitsAcrossInstallments(
  totalSplitAmounts: readonly string[],
  installmentAmounts: readonly string[],
): string[][] {
  if (installmentAmounts.length === 0) {
    throw new Error('Informe ao menos uma parcela.');
  }
  return installmentAmounts.map((amount) => allocateSplits(totalSplitAmounts, amount));
}

/** Calcula quanto falta alocar (`target - sum(allocated)`). Negativo indica excesso. */
export function remainingSplitAmount(targetAmount: string, allocatedAmounts: readonly string[]): string {
  const target = toCents(targetAmount);
  const sum = allocatedAmounts.reduce((acc, value) => acc + toCents(value), 0n);
  return fromCents(target - sum);
}

/** Categoria principal derivada da maior fatia (em empate, a primeira fatia). */
export function primarySplitCategoryId(slices: readonly SplitSliceRef[]): number {
  if (slices.length === 0) {
    throw new Error('Informe ao menos uma fatia.');
  }
  let winner = slices[0];
  let winnerCents = toCents(winner.amount);
  for (let i = 1; i < slices.length; i++) {
    const current = slices[i];
    const currentCents = toCents(current.amount);
    if (currentCents > winnerCents) {
      winner = current;
      winnerCents = currentCents;
    }
  }
  return winner.categoryId;
}
