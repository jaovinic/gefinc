import { Component, inject, input, signal } from '@angular/core';
import type { TransactionSplit } from '@gefinc/core-models';
import { formatBRL } from '@gefinc/utils';
import { ReferenceData } from '../api';

/**
 * Selo compacto expansível que indica um lançamento dividido entre múltiplas categorias e revela
 * cada fatia (cor, nome, nota opcional e valor) ao clicar.
 */
@Component({
  selector: 'gef-split-badge',
  host: { class: 'block' },
  template: `
    <button
      type="button"
      data-testid="split-badge"
      class="mt-1 inline-flex items-center gap-1.5 rounded-full border border-gefinc-border bg-gefinc-surface px-2.5 py-0.5 text-caption font-medium text-gefinc-text transition hover:border-gefinc-primary"
      [attr.aria-expanded]="expanded()"
      (click)="toggle($event)"
    >
      <span class="flex -space-x-1" aria-hidden="true">
        @for (s of splits().slice(0, 3); track s.id) {
          <span
            class="h-2.5 w-2.5 rounded-full border border-gefinc-surface"
            [style.background]="colorOf(s.categoryId)"
          ></span>
        }
      </span>
      <span>Dividido ({{ splits().length }} categorias)</span>
    </button>
    @if (expanded()) {
      <ul
        data-testid="split-details"
        class="mt-1.5 space-y-1 rounded-lg border border-gefinc-border bg-gefinc-surface px-2.5 py-2 text-caption"
      >
        @for (s of splits(); track s.id) {
          <li class="flex items-center justify-between gap-2">
            <span class="flex min-w-0 items-center gap-1.5">
              <span
                class="h-2.5 w-2.5 shrink-0 rounded-full"
                [style.background]="colorOf(s.categoryId)"
                aria-hidden="true"
              ></span>
              <span class="truncate font-medium text-gefinc-text">{{ nameOf(s.categoryId) }}</span>
              @if (s.note) {
                <span class="truncate text-gefinc-muted">· {{ s.note }}</span>
              }
            </span>
            <span class="financial-value shrink-0 text-gefinc-text">{{ money(s.amount) }}</span>
          </li>
        }
      </ul>
    }
  `,
})
export class SplitBadge {
  private readonly reference = inject(ReferenceData);
  readonly splits = input.required<readonly TransactionSplit[]>();
  protected readonly expanded = signal(false);

  protected toggle(event: Event): void {
    event.stopPropagation();
    this.expanded.update((v) => !v);
  }

  protected nameOf(categoryId: number): string {
    return this.reference.category(categoryId)?.name ?? 'Categoria';
  }

  protected colorOf(categoryId: number): string {
    return this.reference.category(categoryId)?.colorHex ?? '#64748B';
  }

  protected money(amount: string): string {
    return formatBRL(amount);
  }
}
