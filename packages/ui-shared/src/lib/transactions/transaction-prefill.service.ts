import { Injectable } from '@angular/core';
import type { CategoryType, Money, RecurrenceType } from '@gefinc/core-models';

/**
 * Dados de pré-preenchimento em memória para conversão em 1 clique do simulador em lançamento.
 * Nunca trafega valores financeiros na URL (FR-003).
 */
export interface TransactionPrefill {
  kind: CategoryType;
  recurrenceType: RecurrenceType;
  amount: Money;
  installments: number;
  accountId: number;
  categoryId: number;
  purchaseDate: string;
  firstDueDate?: string | null;
  description?: string | null;
}

@Injectable({ providedIn: 'root' })
export class TransactionPrefillService {
  private pending: TransactionPrefill | null = null;

  set(prefill: TransactionPrefill): void {
    this.pending = { ...prefill };
  }

  /** Consome e limpa o pré-preenchimento pendente (uso único). */
  take(): TransactionPrefill | null {
    const value = this.pending;
    this.pending = null;
    return value;
  }

  peek(): TransactionPrefill | null {
    return this.pending ? { ...this.pending } : null;
  }

  clear(): void {
    this.pending = null;
  }
}
