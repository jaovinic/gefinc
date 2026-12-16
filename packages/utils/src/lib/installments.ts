import { invoiceDueDate, monthlyDueDate } from './due-date';
import { fromCents, splitMoney, toCents } from './money';

export interface InstallmentParams {
  /** Presentes apenas para cartão de crédito. */
  closingDay?: number;
  dueDay?: number;
  purchaseDate: string;
  /** Obrigatório fora do cartão: vencimento da primeira parcela. */
  firstDueDate?: string;
  total: string;
  count: number;
}

export interface InstallmentPlan {
  number: number;
  amount: string;
  dueDate: string;
}

/**
 * Agenda de parcelas (FR-020 a FR-023), a mesma regra do backend (`InstallmentScheduler`), validada pelos
 * vetores de `packages/core-models/fixtures/installments.json`. No cartão, o vencimento vem do fechamento e
 * do vencimento da fatura; nas demais contas, as parcelas vencem mensalmente a partir da data informada.
 * O resto de centavos fica todo na primeira parcela.
 */
export function scheduleInstallments(params: InstallmentParams): InstallmentPlan[] {
  if (!Number.isInteger(params.count) || params.count < 1 || params.count > 120) {
    throw new Error(`Quantidade de parcelas inválida: ${params.count}`);
  }
  const card = params.closingDay !== undefined && params.dueDay !== undefined;
  let firstDue: string;
  let anchorDay: number;
  if (card) {
    firstDue = invoiceDueDate(params.purchaseDate, params.closingDay as number, params.dueDay as number);
    anchorDay = params.dueDay as number;
  } else {
    if (!params.firstDueDate) {
      throw new Error('Informe o vencimento da primeira parcela.');
    }
    firstDue = params.firstDueDate;
    anchorDay = Number(params.firstDueDate.slice(8, 10));
  }
  const amounts = splitMoney(params.total, params.count);
  return amounts.map((amount, index) => ({
    number: index + 1,
    amount,
    dueDate: index === 0 ? firstDue : monthlyDueDate(firstDue, index, anchorDay),
  }));
}

export interface AnticipationCalculation {
  originalTotal: string;
  discountAmount: string;
  netTotal: string;
  newAmounts: string[];
  discountPercent: number;
}

/**
 * Distribuição proporcional de desconto em antecipação de parcelas, com a mesma regra exata do
 * backend (`InstallmentAnticipationCalculator`): aritmética inteira em centavos (`bigint`),
 * resíduo determinístico na primeira parcela com piso de R$ 0,01 por parcela e soma final exata.
 */
export function calculateAnticipation(amounts: readonly string[], discountAmount: string): AnticipationCalculation {
  if (amounts.length === 0) {
    throw new Error('Informe ao menos uma parcela para antecipar.');
  }
  const n = amounts.length;
  const orig = amounts.map((value) => {
    const cents = toCents(value);
    if (cents < 1n) {
      throw new Error('Cada parcela deve ter valor mínimo de R$ 0,01.');
    }
    return cents;
  });
  const totalOrig = orig.reduce((acc, c) => acc + c, 0n);
  const discount = toCents(discountAmount);
  if (discount < 0n) {
    throw new Error('O desconto não pode ser negativo.');
  }
  const maxDiscount = totalOrig - BigInt(n);
  if (discount > maxDiscount) {
    throw new Error('O desconto ultrapassa o limite permitido (mínimo de R$ 0,01 por parcela).');
  }

  const netCents = totalOrig - discount;
  const discountPercent =
    discount === 0n ? 0 : Math.round((Number(discount) / Number(totalOrig)) * 10_000) / 100;

  if (discount === 0n) {
    return {
      originalTotal: fromCents(totalOrig),
      discountAmount: fromCents(discount),
      netTotal: fromCents(netCents),
      newAmounts: orig.map(fromCents),
      discountPercent,
    };
  }

  let distributed = 0n;
  const newCents = orig.map((cents) => {
    const share = (discount * cents) / totalOrig;
    distributed += share;
    return cents - share;
  });

  const remainder = discount - distributed;
  if (remainder > 0n) {
    newCents[0] -= remainder;
    if (newCents[0] < 1n) {
      let deficit = 1n - newCents[0];
      newCents[0] = 1n;
      for (let i = 1; i < n && deficit > 0n; i++) {
        const available = newCents[i] - 1n;
        if (available > 0n) {
          const take = available < deficit ? available : deficit;
          newCents[i] -= take;
          deficit -= take;
        }
      }
    }
  }

  return {
    originalTotal: fromCents(totalOrig),
    discountAmount: fromCents(discount),
    netTotal: fromCents(netCents),
    newAmounts: newCents.map(fromCents),
    discountPercent,
  };
}
