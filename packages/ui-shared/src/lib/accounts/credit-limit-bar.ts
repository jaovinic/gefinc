import { Component, computed, input } from '@angular/core';
import type { Money } from '@gefinc/core-models';
import { formatBRL } from '@gefinc/utils';
import { creditLimitSummary, formatLimitPercent } from './credit-limit';

/**
 * Barra visual de limite de crédito do cartão: exibe utilizado / total, disponível (ou excedido em)
 * e barra de progresso acessível com destaque em >= 80% e excedido.
 */
@Component({
  selector: 'gef-credit-limit-bar',
  host: { class: 'block' },
  template: `
    @if (summary(); as s) {
      <div class="space-y-1" data-testid="credit-limit-bar" [attr.data-status]="s.status">
        <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-caption">
          <span class="financial-value font-medium text-gefinc-text">
            {{ money(s.usedLimit) }}
            <span class="font-normal text-gefinc-muted">/ {{ money(s.creditLimit) }}</span>
          </span>
          <span
            class="financial-value font-semibold"
            [class.text-gefinc-danger]="s.status === 'EXCEEDED'"
            [class.text-gefinc-warning]="s.status === 'WARNING'"
            [class.text-gefinc-primary]="s.status === 'OK'"
            data-testid="credit-limit-available"
          >
            @if (s.exceeded && s.exceededBy) {
              Excedido em {{ money(s.exceededBy) }}
            } @else {
              Disponível {{ money(s.availableLimit) }}
            }
          </span>
        </div>
        <div
          class="h-2 w-full overflow-hidden rounded-full bg-gefinc-border/60"
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax="100"
          [attr.aria-valuenow]="s.progressWidth"
          [attr.aria-label]="'Uso do limite de crédito: ' + percent(s.usagePercent)"
        >
          <div
            class="h-full rounded-full transition-all"
            [style.width.%]="s.progressWidth"
            [class.bg-gefinc-danger]="s.status === 'EXCEEDED'"
            [class.bg-gefinc-warning]="s.status === 'WARNING'"
            [class.bg-gefinc-primary]="s.status === 'OK'"
          ></div>
        </div>
      </div>
    }
  `,
})
export class CreditLimitBar {
  readonly creditLimit = input<Money | null | undefined>(null);
  readonly usedLimit = input<Money | null | undefined>(null);
  readonly availableLimit = input<Money | null | undefined>(null);

  protected readonly summary = computed(() =>
    creditLimitSummary(this.creditLimit(), this.usedLimit(), this.availableLimit()),
  );

  protected money(value: Money): string {
    return formatBRL(value);
  }

  protected percent(value: number): string {
    return formatLimitPercent(value);
  }
}
