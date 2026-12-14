import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { CategoryBudgetItem, CategoryType, Money, Month } from '@gefinc/core-models';
import { formatBRL, toCents } from '@gefinc/utils';
import { BudgetsApi } from '../api';
import { Icon } from '../icons/icon';
import { formatUsagePercent, projectBudgetAlert } from './budget-status';

/**
 * Aviso contextual discreto de orçamento ao selecionar uma categoria de despesa no lançamento
 * (Web e Mobile). Só aparece quando a categoria tem orçamento próximo (>= 80%) ou acima do limite
 * (>= 100%), considerando também o valor que está sendo preenchido.
 */
@Component({
  selector: 'gef-budget-hint',
  host: { class: 'block' },
  imports: [Icon],
  template: `
    @if (alert(); as a) {
      <div
        class="mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-caption"
        [class.border-gefinc-danger/50]="a.status === 'EXCEEDED'"
        [class.bg-gefinc-danger-soft]="a.status === 'EXCEEDED'"
        [class.text-gefinc-danger]="a.status === 'EXCEEDED'"
        [class.border-gefinc-warning/50]="a.status === 'WARNING'"
        [class.bg-gefinc-warning/10]="a.status === 'WARNING'"
        [class.text-gefinc-warning]="a.status === 'WARNING'"
        role="status"
        aria-live="polite"
        data-testid="budget-hint"
        [attr.data-status]="a.status"
      >
        <gef-icon name="alert" class="mt-0.5 shrink-0" [size]="14" />
        <p class="leading-snug">{{ message(a) }}</p>
      </div>
    }
  `,
})
export class BudgetHint {
  private readonly api = inject(BudgetsApi);

  readonly kind = input<CategoryType>('EXPENSE');
  readonly categoryId = input<number>(0);
  readonly month = input<Month | null>(null);
  readonly pendingAmount = input<Money | null>(null);

  private readonly loadedMonth = signal<Month | null>(null);
  private readonly itemsByCategory = signal<Map<number, CategoryBudgetItem>>(new Map());

  protected readonly alert = computed(() => {
    if (this.kind() !== 'EXPENSE') {
      return null;
    }
    const id = this.categoryId();
    if (!id || id <= 0) {
      return null;
    }
    const item = this.itemsByCategory().get(id);
    return projectBudgetAlert(item, this.pendingAmount());
  });

  constructor() {
    effect(() => {
      const kind = this.kind();
      const categoryId = this.categoryId();
      const month = this.month();
      if (kind !== 'EXPENSE' || !categoryId || categoryId <= 0 || !month || !/^\d{4}-\d{2}$/.test(month)) {
        return;
      }
      if (untracked(() => this.loadedMonth()) === month) {
        return;
      }
      untracked(() => {
        this.loadedMonth.set(month);
        this.api.get(month).subscribe({
          next: (summary) => {
            if (this.loadedMonth() !== month) {
              return;
            }
            const map = new Map<number, CategoryBudgetItem>();
            for (const item of summary.items) {
              map.set(item.categoryId, item);
            }
            this.itemsByCategory.set(map);
          },
          error: () => {
            // Falha na consulta de orçamento não deve bloquear nem poluir o lançamento.
          },
        });
      });
    });
  }

  protected message(a: NonNullable<ReturnType<BudgetHint['alert']>>): string {
    const remainingBeforeCents = toCents(a.remainingBefore);
    if (a.status === 'EXCEEDED') {
      if (remainingBeforeCents <= 0n) {
        return `Orçamento estourado (${formatUsagePercent(a.projectedPercent)} do limite de ${formatBRL(a.limitAmount)}). Excedido em ${formatBRL(a.remainingAfter.replace('-', ''))}.`;
      }
      return `Este lançamento ultrapassa o orçamento (${formatUsagePercent(a.projectedPercent)}). Disponível antes: ${formatBRL(a.remainingBefore)}.`;
    }
    return `Orçamento em atenção (${formatUsagePercent(a.projectedPercent)}). Restante disponível: ${formatBRL(a.remainingAfter)}.`;
  }
}
