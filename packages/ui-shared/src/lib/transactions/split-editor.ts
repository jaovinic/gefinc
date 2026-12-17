import { Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Category, TransactionSplitInput } from '@gefinc/core-models';
import { formatBRL, isValidMoney, primarySplitCategoryId, remainingSplitAmount, splitMoney, toCents } from '@gefinc/utils';
import { MoneyInput } from '../money-input/money-input';
import { Select, type SelectOption } from '../select/select';

export interface SplitDraftRow {
  categoryId: number;
  amount: string | null;
  note: string;
}

export interface SplitValidationResult {
  valid: boolean;
  error: string | null;
  inputs: TransactionSplitInput[];
  primaryCategoryId: number;
}

export const MIN_SPLIT_ROWS = 2;
export const MAX_SPLIT_ROWS = 20;

export function createDefaultSplitRows(initialCategoryId = 0, totalAmount: string | null = null): SplitDraftRow[] {
  if (totalAmount && isValidMoney(totalAmount) && toCents(totalAmount) >= 2n) {
    const [first, second] = splitMoney(totalAmount, 2);
    return [
      { categoryId: initialCategoryId, amount: first, note: '' },
      { categoryId: 0, amount: second, note: '' },
    ];
  }
  return [
    { categoryId: initialCategoryId, amount: null, note: '' },
    { categoryId: 0, amount: null, note: '' },
  ];
}

export function validateSplitRows(rows: readonly SplitDraftRow[], totalAmount: string | null): SplitValidationResult {
  if (!totalAmount || !isValidMoney(totalAmount) || toCents(totalAmount) <= 0n) {
    return { valid: false, error: 'Informe um valor total válido antes de dividir.', inputs: [], primaryCategoryId: 0 };
  }
  if (rows.length < MIN_SPLIT_ROWS) {
    return { valid: false, error: 'Informe pelo menos 2 categorias para dividir.', inputs: [], primaryCategoryId: 0 };
  }
  if (rows.length > MAX_SPLIT_ROWS) {
    return { valid: false, error: 'No máximo 20 categorias na divisão.', inputs: [], primaryCategoryId: 0 };
  }
  const seen = new Set<number>();
  const inputs: TransactionSplitInput[] = [];
  for (const row of rows) {
    if (!row.categoryId || row.categoryId <= 0) {
      return { valid: false, error: 'Escolha a categoria de todas as fatias.', inputs: [], primaryCategoryId: 0 };
    }
    if (seen.has(row.categoryId)) {
      return { valid: false, error: 'Não repita a mesma categoria na divisão.', inputs: [], primaryCategoryId: 0 };
    }
    seen.add(row.categoryId);
    if (!row.amount || !isValidMoney(row.amount) || toCents(row.amount) < 1n) {
      return { valid: false, error: 'Cada fatia deve ter valor mínimo de R$ 0,01.', inputs: [], primaryCategoryId: 0 };
    }
    const trimmedNote = row.note.trim();
    inputs.push({
      categoryId: row.categoryId,
      amount: row.amount,
      ...(trimmedNote ? { note: trimmedNote } : {}),
    });
  }
  const rem = remainingSplitAmount(
    totalAmount,
    inputs.map((i) => i.amount),
  );
  if (rem !== '0.00') {
    const remCents = toCents(rem);
    const label = remCents > 0n ? `Faltam ${formatBRL(rem)} para fechar o valor total.` : `As fatias excedem o total em ${formatBRL(rem.slice(1))}.`;
    return { valid: false, error: label, inputs: [], primaryCategoryId: 0 };
  }
  return {
    valid: true,
    error: null,
    inputs,
    primaryCategoryId: primarySplitCategoryId(inputs),
  };
}

/**
 * Editor de divisão de lançamento entre múltiplas categorias com indicador em tempo real de
 * "valor restante a alocar", divisão igualitária rápida e notas opcionais por fatia.
 */
@Component({
  selector: 'gef-split-editor',
  host: { class: 'block' },
  imports: [FormsModule, MoneyInput, Select],
  template: `
    <div class="space-y-3 rounded-xl border border-gefinc-border bg-gefinc-surface p-3" data-testid="split-editor">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p
          data-testid="split-remaining"
          class="financial-value text-caption font-semibold"
          [class.text-gefinc-primary]="remainingState() === 'exact'"
          [class.text-gefinc-warning]="remainingState() === 'remaining'"
          [class.text-gefinc-danger]="remainingState() === 'over'"
          [class.text-gefinc-muted]="remainingState() === 'idle'"
          aria-live="polite"
        >
          {{ remainingLabel() }}
        </p>
        @if (canSplitEqually()) {
          <button type="button" class="text-caption font-medium text-gefinc-primary hover:underline" (click)="splitEqually()">
            Dividir igualmente
          </button>
        }
      </div>

      <div class="space-y-2.5">
        @for (row of value(); track $index; let idx = $index) {
          <div class="grid gap-2 rounded-lg border border-gefinc-border p-2.5 sm:grid-cols-12 sm:items-end" data-testid="split-row">
            <div class="sm:col-span-5">
              <gef-select
                [label]="'Categoria ' + (idx + 1)"
                [options]="categoryOptions()"
                [ngModel]="row.categoryId"
                [ngModelOptions]="{ standalone: true }"
                (ngModelChange)="updateRow(idx, { categoryId: $event })"
              />
            </div>
            <div class="sm:col-span-3">
              <gef-money-input
                label="Valor"
                [ngModel]="row.amount"
                [ngModelOptions]="{ standalone: true }"
                (ngModelChange)="updateRow(idx, { amount: $event })"
              />
            </div>
            <div class="sm:col-span-3">
              <label class="gef-label" [for]="'split-note-' + idx">Detalhe</label>
              <input
                [id]="'split-note-' + idx"
                type="text"
                maxlength="120"
                class="gef-input"
                placeholder="Opcional"
                [ngModel]="row.note"
                [ngModelOptions]="{ standalone: true }"
                (ngModelChange)="updateRow(idx, { note: $event })"
              />
            </div>
            <div class="flex justify-end sm:col-span-1">
              <button
                type="button"
                class="gef-btn-secondary px-2.5 py-2 text-caption"
                [disabled]="value().length <= minRows"
                [attr.aria-label]="'Remover fatia ' + (idx + 1)"
                data-testid="split-remove"
                (click)="removeRow(idx)"
              >
                ×
              </button>
            </div>
          </div>
        }
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          class="gef-btn-secondary text-caption"
          [disabled]="value().length >= maxRows"
          data-testid="split-add"
          (click)="addRow()"
        >
          + Adicionar categoria
        </button>
        <span class="text-caption text-gefinc-muted">{{ value().length }}/{{ maxRows }} categorias</span>
      </div>

      @if (serverError(); as message) {
        <p class="gef-field-error" role="alert">{{ message }}</p>
      }
    </div>
  `,
})
export class SplitEditor {
  readonly totalAmount = input<string | null>(null);
  readonly categories = input.required<readonly Category[]>();
  readonly value = input<readonly SplitDraftRow[]>([]);
  readonly serverError = input<string | null>(null);
  readonly valueChange = output<SplitDraftRow[]>();

  protected readonly minRows = MIN_SPLIT_ROWS;
  protected readonly maxRows = MAX_SPLIT_ROWS;

  protected readonly categoryOptions = computed<SelectOption[]>(() => [
    { value: 0, label: 'Selecione…' },
    ...this.categories().map((c) => ({ value: c.id, label: c.name })),
  ]);

  private readonly remaining = computed<string | null>(() => {
    const total = this.totalAmount();
    if (!total || !isValidMoney(total) || toCents(total) <= 0n) {
      return null;
    }
    const validAmounts = this.value()
      .map((r) => r.amount)
      .filter((a): a is string => !!a && isValidMoney(a));
    return remainingSplitAmount(total, validAmounts);
  });

  protected readonly remainingState = computed<'idle' | 'exact' | 'remaining' | 'over'>(() => {
    const rem = this.remaining();
    if (rem === null) {
      return 'idle';
    }
    const cents = toCents(rem);
    if (cents === 0n) {
      return 'exact';
    }
    return cents > 0n ? 'remaining' : 'over';
  });

  protected readonly remainingLabel = computed(() => {
    const rem = this.remaining();
    if (rem === null) {
      return 'Informe o valor total acima para acompanhar a divisão.';
    }
    const cents = toCents(rem);
    if (cents === 0n) {
      return 'Divisão fechada · restante R$ 0,00';
    }
    if (cents > 0n) {
      return `Restante a alocar: ${formatBRL(rem)}`;
    }
    return `Excedido em: ${formatBRL(rem.slice(1))}`;
  });

  protected readonly canSplitEqually = computed(() => {
    const total = this.totalAmount();
    const len = this.value().length;
    return !!total && isValidMoney(total) && len >= MIN_SPLIT_ROWS && toCents(total) >= BigInt(len);
  });

  protected updateRow(index: number, patch: Partial<SplitDraftRow>): void {
    const next = this.value().map((row, idx) => (idx === index ? { ...row, ...patch } : row));
    this.valueChange.emit(next);
  }

  protected addRow(): void {
    if (this.value().length >= MAX_SPLIT_ROWS) {
      return;
    }
    const rem = this.remaining();
    const suggested = rem && toCents(rem) > 0n ? rem : null;
    this.valueChange.emit([...this.value(), { categoryId: 0, amount: suggested, note: '' }]);
  }

  protected removeRow(index: number): void {
    if (this.value().length <= MIN_SPLIT_ROWS) {
      return;
    }
    this.valueChange.emit(this.value().filter((_, idx) => idx !== index));
  }

  protected splitEqually(): void {
    const total = this.totalAmount();
    const rows = this.value();
    if (!total || !isValidMoney(total) || rows.length < MIN_SPLIT_ROWS) {
      return;
    }
    const amounts = splitMoney(total, rows.length);
    this.valueChange.emit(rows.map((row, idx) => ({ ...row, amount: amounts[idx] })));
  }
}
