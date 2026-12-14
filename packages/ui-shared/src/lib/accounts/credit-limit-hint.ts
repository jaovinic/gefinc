import { Component, computed, input } from '@angular/core';
import type { Account, CategoryType, Money } from '@gefinc/core-models';
import { formatBRL, toCents } from '@gefinc/utils';
import { Icon } from '../icons/icon';
import { formatLimitPercent, projectCreditLimitAlert } from './credit-limit';

/**
 * Aviso contextual não-bloqueante de limite de crédito ao lançar uma despesa no cartão (Web e Mobile).
 * Aparece quando a compra (à vista ou total parcelado) ultrapassa o limite disponível ou eleva o uso
 * para >= 80%.
 */
@Component({
  selector: 'gef-credit-limit-hint',
  host: { class: 'block' },
  imports: [Icon],
  template: `
    @if (alert(); as a) {
      <div
        class="mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-caption"
        [class.border-gefinc-danger/50]="a.status === 'EXCEEDED'"
        [class.bg-gefinc-danger/10]="a.status === 'EXCEEDED'"
        [class.text-gefinc-danger]="a.status === 'EXCEEDED'"
        [class.border-gefinc-warning/50]="a.status === 'WARNING'"
        [class.bg-gefinc-warning/10]="a.status === 'WARNING'"
        [class.text-gefinc-warning]="a.status === 'WARNING'"
        role="status"
        aria-live="polite"
        data-testid="credit-limit-hint"
        [attr.data-status]="a.status"
      >
        <gef-icon name="alert" class="mt-0.5 shrink-0" [size]="14" />
        <p class="leading-snug">{{ message(a) }}</p>
      </div>
    }
  `,
})
export class CreditLimitHint {
  readonly kind = input<CategoryType>('EXPENSE');
  readonly account = input<Account | null | undefined>(null);
  readonly purchaseTotal = input<Money | null | undefined>(null);

  protected readonly alert = computed(() => {
    if (this.kind() !== 'EXPENSE') {
      return null;
    }
    return projectCreditLimitAlert(this.account(), this.purchaseTotal());
  });

  protected message(a: NonNullable<ReturnType<CreditLimitHint['alert']>>): string {
    const beforeCents = toCents(a.availableBefore);
    if (a.status === 'EXCEEDED') {
      if (beforeCents <= 0n) {
        return `Limite do cartão excedido (${formatLimitPercent(a.projectedPercent)} do limite de ${formatBRL(a.creditLimit)}). Excedido em ${formatBRL(a.availableAfter.replace('-', ''))}.`;
      }
      return `Esta compra ultrapassa o limite do cartão (${formatLimitPercent(a.projectedPercent)}). Disponível antes: ${formatBRL(a.availableBefore)}.`;
    }
    return `Limite do cartão em atenção (${formatLimitPercent(a.projectedPercent)}). Restante disponível: ${formatBRL(a.availableAfter)}.`;
  }
}
