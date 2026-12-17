import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { AlertPreference } from '@gefinc/core-models';
import { AlertsApi } from '../api/alerts.api';
import { NoticeService } from '../api/notice.service';
import { messageFor, toProblem } from '../api/problem';
import { Icon } from '../icons/icon';
import { Select, type SelectOption } from '../select/select';

const DEFAULT_PREFS: AlertPreference = {
  budgetAlertsEnabled: true,
  cardClosingAlertsEnabled: true,
  cardClosingDaysBefore: 3,
  lowLimitAlertsEnabled: true,
  cashflowAlertsEnabled: true,
  atypicalSpendingAlertsEnabled: true,
};

/**
 * Cartão de preferências de alertas inteligentes (orçamento, fechamento de fatura,
 * limite baixo, fluxo de caixa negativo e gastos atípicos).
 */
@Component({
  selector: 'gef-alert-preferences-card',
  imports: [FormsModule, Icon, Select],
  template: `
    <section class="space-y-4 gef-card p-4" aria-labelledby="smart-alerts-prefs-title" data-testid="alert-preferences-card">
      <div>
        <h2 id="smart-alerts-prefs-title" class="flex items-center gap-2 text-title-md font-bold">
          <gef-icon name="bell" [size]="18" />
          Alertas inteligentes
        </h2>
        <p class="mt-1 text-body-base text-gefinc-muted">
          Escolha quais alertas automáticos deseja receber na sua central.
        </p>
      </div>

      @if (error(); as message) {
        <p class="gef-alert-error" role="alert">{{ message }}</p>
      }

      @if (loading()) {
        <p class="text-body-base text-gefinc-muted">Carregando preferências…</p>
      } @else {
        <div class="space-y-3">
          <label class="gef-switch-row">
            <input
              type="checkbox"
              role="switch"
              class="gef-switch"
              aria-label="Alertas de orçamento"
              [checked]="prefs().budgetAlertsEnabled"
              [disabled]="saving()"
              (change)="toggle('budgetAlertsEnabled', $event)"
            />
            <span>Orçamento (80% e 100% do limite)</span>
          </label>

          <label class="gef-switch-row">
            <input
              type="checkbox"
              role="switch"
              class="gef-switch"
              aria-label="Alertas de fechamento de fatura"
              [checked]="prefs().cardClosingAlertsEnabled"
              [disabled]="saving()"
              (change)="toggle('cardClosingAlertsEnabled', $event)"
            />
            <span>Fechamento próximo da fatura do cartão</span>
          </label>

          @if (prefs().cardClosingAlertsEnabled) {
            <div class="pl-2">
              <gef-select
                label="Avisar com antecedência de"
                [options]="daysOptions"
                [ngModel]="prefs().cardClosingDaysBefore"
                (ngModelChange)="changeDays($event)"
              />
            </div>
          }

          <label class="gef-switch-row">
            <input
              type="checkbox"
              role="switch"
              class="gef-switch"
              aria-label="Alertas de limite baixo do cartão"
              [checked]="prefs().lowLimitAlertsEnabled"
              [disabled]="saving()"
              (change)="toggle('lowLimitAlertsEnabled', $event)"
            />
            <span>Limite disponível baixo no cartão (&lt; 20%)</span>
          </label>

          <label class="gef-switch-row">
            <input
              type="checkbox"
              role="switch"
              class="gef-switch"
              aria-label="Alertas de fluxo de caixa negativo"
              [checked]="prefs().cashflowAlertsEnabled"
              [disabled]="saving()"
              (change)="toggle('cashflowAlertsEnabled', $event)"
            />
            <span>Saldo projetado negativo nos próximos 15 dias</span>
          </label>

          <label class="gef-switch-row">
            <input
              type="checkbox"
              role="switch"
              class="gef-switch"
              aria-label="Alertas de gastos atípicos"
              [checked]="prefs().atypicalSpendingAlertsEnabled"
              [disabled]="saving()"
              (change)="toggle('atypicalSpendingAlertsEnabled', $event)"
            />
            <span>Gastos atípicos por categoria ou lançamento</span>
          </label>
        </div>
      }
    </section>
  `,
})
export class AlertPreferencesCard implements OnInit {
  private readonly api = inject(AlertsApi);
  private readonly notices = inject(NoticeService);

  protected readonly prefs = signal<AlertPreference>(DEFAULT_PREFS);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly daysOptions: SelectOption[] = Array.from({ length: 15 }, (_, i) => {
    const d = i + 1;
    return { value: d, label: d === 1 ? '1 dia antes' : `${d} dias antes` };
  });

  ngOnInit(): void {
    this.api.getPreferences().subscribe({
      next: (loaded) => {
        this.prefs.set(loaded);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(messageFor(toProblem(err)));
      },
    });
  }

  protected toggle(
    key: Exclude<keyof AlertPreference, 'cardClosingDaysBefore'>,
    event: Event,
  ): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.save({ ...this.prefs(), [key]: checked });
  }

  protected changeDays(value: number | string | null): void {
    const days = Number(value);
    if (!Number.isInteger(days) || days < 1 || days > 15) {
      return;
    }
    this.save({ ...this.prefs(), cardClosingDaysBefore: days });
  }

  private save(next: AlertPreference): void {
    const previous = this.prefs();
    this.prefs.set(next);
    this.saving.set(true);
    this.error.set(null);
    this.api.updatePreferences(next).subscribe({
      next: (saved) => {
        this.prefs.set(saved);
        this.saving.set(false);
        this.notices.toast('Preferências de alertas atualizadas.');
      },
      error: (err: unknown) => {
        this.prefs.set(previous);
        this.saving.set(false);
        this.error.set(messageFor(toProblem(err)));
      },
    });
  }
}
