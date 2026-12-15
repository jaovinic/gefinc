import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import type { CashflowDaily, CashflowDay, CashflowMonth } from '@gefinc/core-models';
import { currentMonth, formatBRL, monthLabelBR } from '@gefinc/utils';
import { CASHFLOW_MONTHS, HolderViewService, InvoicesApi, NoticeService, isOfflineProblem, messageFor, toProblem } from '../api';
import { CashflowChart, CashflowChartPoint } from '../charts/cashflow-chart';
import { HolderSwitch } from '../holder-switch/holder-switch';
import { MonthPicker } from '../month-picker/month-picker';
import { ErrorView, LoadingView } from '../state-views/state-views';
import { Viewport } from '../viewport/viewport';

/** Fluxo de caixa mensal acumulado e curva diária de saldo projetado (FR-028 / Issue #36). */
@Component({
  selector: 'gef-cashflow-page',
  imports: [CashflowChart, ErrorView, HolderSwitch, LoadingView, MonthPicker],
  template: `
    <section class="space-y-4">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-title-lg font-bold">Fluxo de caixa</h1>
        <div class="flex flex-wrap items-center gap-3">
          <gef-holder-switch />
          <gef-month-picker [(value)]="from" />
        </div>
      </header>

      @if (loading()) {
        <gef-loading message="Calculando projeção de caixa…" />
      } @else if (error()) {
        <gef-error [message]="error()!" [variant]="offline() ? 'offline' : 'error'" (retry)="load()" />
      } @else {
        @if (rows().length > 0) {
          <div class="grid gap-3 sm:grid-cols-3" aria-label="Resumo da projeção de caixa">
            <div class="gef-card p-4" data-testid="cashflow-opening">
              <p class="text-caption uppercase text-gefinc-muted">Saldo inicial</p>
              <p
                class="financial-value mt-1 text-title-md font-bold"
                [class.text-gefinc-danger]="isNegativeValue(rows()[0].openingBalance)"
              >
                {{ money(rows()[0].openingBalance) }}
              </p>
            </div>

            @if (lowestMonthly(); as minMonth) {
              <div
                class="gef-card p-4"
                data-testid="cashflow-lowest-monthly"
                [class.border-gefinc-danger/50]="isNegativeValue(minMonth.projectedEndBalance)"
                [class.bg-gefinc-danger/10]="isNegativeValue(minMonth.projectedEndBalance)"
              >
                <p class="text-caption uppercase text-gefinc-muted">Menor saldo projetado</p>
                <p
                  class="financial-value mt-1 text-title-md font-bold"
                  [class.text-gefinc-danger]="isNegativeValue(minMonth.projectedEndBalance)"
                  [attr.data-negative]="isNegativeValue(minMonth.projectedEndBalance)"
                >
                  {{ money(minMonth.projectedEndBalance) }}
                </p>
                <p class="mt-0.5 text-caption text-gefinc-muted">
                  em {{ label(minMonth.month) }}
                  @if (isNegativeValue(minMonth.projectedEndBalance)) {
                    <span class="ml-1 font-semibold text-gefinc-danger">· Atenção: saldo negativo</span>
                  }
                </p>
              </div>
            }

            @if (daily(); as d) {
              <div
                class="gef-card p-4"
                data-testid="cashflow-lowest-daily"
                [class.border-gefinc-danger/50]="isNegativeValue(d.lowestBalance)"
                [class.bg-gefinc-danger/10]="isNegativeValue(d.lowestBalance)"
              >
                <p class="text-caption uppercase text-gefinc-muted">Menor saldo em {{ label(d.month) }}</p>
                <p
                  class="financial-value mt-1 text-title-md font-bold"
                  [class.text-gefinc-danger]="isNegativeValue(d.lowestBalance)"
                >
                  {{ money(d.lowestBalance) }}
                </p>
                <p class="mt-0.5 text-caption text-gefinc-muted">
                  em {{ shortDate(d.lowestBalanceDate) }}
                  @if (isNegativeValue(d.lowestBalance)) {
                    <span class="ml-1 font-semibold text-gefinc-danger">· Vale negativo</span>
                  }
                </p>
              </div>
            }
          </div>

          <div class="gef-card space-y-3 p-4" data-testid="cashflow-monthly-chart">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h2 class="text-title-sm font-semibold">Saldo projetado acumulado (12 meses)</h2>
              @if (negativeMonthsCount() > 0) {
                <span
                  role="status"
                  class="inline-flex items-center rounded-full border border-gefinc-danger/40 bg-gefinc-danger/10 px-2.5 py-0.5 text-caption font-semibold text-gefinc-danger"
                >
                  {{ negativeMonthsCount() }} {{ negativeMonthsCount() === 1 ? 'mês negativo' : 'meses negativos' }}
                </span>
              }
            </div>
            <gef-cashflow-chart
              [points]="monthlyChartPoints()"
              [compact]="viewport.compact()"
              ariaLabel="Evolução mensal do saldo projetado"
            />
          </div>
        }

        @if (daily(); as d) {
          <div class="gef-card space-y-3 p-4" data-testid="cashflow-daily-section">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h2 class="text-title-sm font-semibold">
                Curva diária — {{ label(d.month) }}
                @if (isPast(d.month)) {
                  <span class="font-normal text-gefinc-muted">(saldo realizado)</span>
                }
              </h2>
              @if (negativeDaysCount() > 0) {
                <span
                  role="status"
                  class="inline-flex items-center rounded-full border border-gefinc-danger/40 bg-gefinc-danger/10 px-2.5 py-0.5 text-caption font-semibold text-gefinc-danger"
                >
                  {{ negativeDaysCount() }} {{ negativeDaysCount() === 1 ? 'dia negativo' : 'dias negativos' }}
                </span>
              }
            </div>
            <gef-cashflow-chart
              [points]="dailyChartPoints()"
              [compact]="viewport.compact()"
              [ariaLabel]="'Curva diária do saldo ' + (isPast(d.month) ? 'realizado' : 'projetado') + ' em ' + label(d.month)"
            />
            @if (dailyHighlights().length > 0) {
              <ul class="divide-y divide-gefinc-border text-body-base" aria-label="Dias com movimentação ou saldo negativo">
                @for (day of dailyHighlights(); track day.date) {
                  <li
                    data-testid="cashflow-day-row"
                    class="flex flex-wrap items-center justify-between gap-2 py-2"
                    [class.bg-gefinc-danger/10]="isNegativeValue(day.projectedBalance)"
                    [class.px-2]="isNegativeValue(day.projectedBalance)"
                    [class.rounded-lg]="isNegativeValue(day.projectedBalance)"
                  >
                    <span class="font-medium">{{ shortDate(day.date) }}</span>
                    <span class="flex flex-wrap items-center gap-3 text-caption">
                      @if (!isZero(day.income)) {
                        <span class="financial-value text-gefinc-primary">+{{ money(day.income) }}</span>
                      }
                      @if (!isZero(day.expense)) {
                        <span class="financial-value text-gefinc-muted">-{{ money(day.expense) }}</span>
                      }
                      <span
                        class="financial-value text-body-base font-semibold"
                        [class.text-gefinc-danger]="isNegativeValue(day.projectedBalance)"
                        [attr.data-negative]="isNegativeValue(day.projectedBalance)"
                      >
                        {{ money(day.projectedBalance) }}
                      </span>
                    </span>
                  </li>
                }
              </ul>
            }
          </div>
        }

        @if (viewport.compact()) {
          <ul class="space-y-3" aria-label="Projeção mensal de fluxo de caixa">
            @for (row of rows(); track row.month) {
              <li
                data-testid="cashflow-card"
                class="gef-card p-4"
                [class.border-gefinc-danger]="isNegativeValue(row.projectedEndBalance)"
              >
                <div class="flex items-center justify-between gap-2">
                  <p class="font-semibold">
                    {{ label(row.month) }}
                    @if (isPast(row.month)) {
                      <span
                        data-testid="cashflow-realized"
                        class="ml-2 rounded-full border border-gefinc-border px-2 py-0.5 text-micro font-bold uppercase text-gefinc-muted"
                      >
                        Realizado
                      </span>
                    }
                  </p>
                  @if (isNegativeValue(row.projectedEndBalance)) {
                    <span class="rounded-full bg-gefinc-danger/10 px-2 py-0.5 text-micro font-bold uppercase text-gefinc-danger">
                      Negativo
                    </span>
                  }
                </div>
                <dl class="mt-2 space-y-1 text-body-base">
                  <div class="flex justify-between gap-3">
                    <dt class="text-gefinc-muted">Saldo inicial</dt>
                    <dd class="financial-value">{{ money(row.openingBalance) }}</dd>
                  </div>
                  <div class="flex justify-between gap-3">
                    <dt class="text-gefinc-muted">Receitas previstas</dt>
                    <dd class="financial-value text-gefinc-primary">{{ money(row.expectedIncome) }}</dd>
                  </div>
                  <div class="flex justify-between gap-3">
                    <dt class="text-gefinc-muted">Despesas previstas</dt>
                    <dd class="financial-value">{{ money(row.expectedExpense) }}</dd>
                  </div>
                  <div class="flex justify-between gap-3" data-testid="cashflow-goal-deposits">
                    <dt class="text-gefinc-muted">Guardado em metas</dt>
                    <dd class="financial-value">{{ money(row.goalDeposits) }}</dd>
                  </div>
                  <div class="flex justify-between gap-3" data-testid="cashflow-goal-withdrawals">
                    <dt class="text-gefinc-muted">Resgatado de metas</dt>
                    <dd class="financial-value">{{ money(row.goalWithdrawals) }}</dd>
                  </div>
                  <div class="flex justify-between gap-3">
                    <dt class="text-gefinc-muted">Saldo residual</dt>
                    <dd class="financial-value" [class.text-gefinc-danger]="isNegative(row)">
                      {{ money(row.residual) }}
                    </dd>
                  </div>
                  <div class="flex justify-between gap-3 border-t border-gefinc-border pt-1">
                    <dt class="font-semibold">Saldo projetado</dt>
                    <dd
                      class="financial-value font-semibold"
                      [class.text-gefinc-danger]="isNegativeValue(row.projectedEndBalance)"
                      [attr.data-negative]="isNegativeValue(row.projectedEndBalance)"
                    >
                      {{ money(row.projectedEndBalance) }}
                    </dd>
                  </div>
                </dl>
              </li>
            }
          </ul>
        } @else {
          <div
            class="overflow-x-auto rounded-xl border border-gefinc-border"
            role="region"
            tabindex="0"
            aria-label="Tabela da projeção mensal, com rolagem horizontal quando não couber"
          >
            <table class="w-full text-left text-body-base" aria-label="Projeção mensal de fluxo de caixa">
              <thead class="bg-gefinc-surface text-caption uppercase text-gefinc-muted">
                <tr>
                  <th class="px-2 py-3 xl:px-3">Mês</th>
                  <th class="px-2 py-3 xl:px-3 text-right">Saldo inicial</th>
                  <th class="px-2 py-3 xl:px-3 text-right">Receitas previstas</th>
                  <th class="px-2 py-3 xl:px-3 text-right">Despesas previstas</th>
                  <th class="px-2 py-3 xl:px-3 text-right">Guardado em metas</th>
                  <th class="px-2 py-3 xl:px-3 text-right">Resgatado de metas</th>
                  <th class="px-2 py-3 xl:px-3 text-right">Saldo residual</th>
                  <th class="px-2 py-3 xl:px-3 text-right">Saldo projetado</th>
                </tr>
              </thead>
              <tbody>
                @for (row of rows(); track row.month) {
                  <tr
                    class="border-t border-gefinc-border"
                    [class.bg-gefinc-danger/10]="isNegativeValue(row.projectedEndBalance)"
                  >
                    <td class="px-2 py-3 xl:px-3 font-medium">
                      {{ label(row.month) }}
                      @if (isPast(row.month)) {
                        <span
                          data-testid="cashflow-realized"
                          class="ml-2 rounded-full border border-gefinc-border px-2 py-0.5 text-micro font-bold uppercase text-gefinc-muted"
                        >
                          Realizado
                        </span>
                      }
                      @if (isNegativeValue(row.projectedEndBalance)) {
                        <span class="ml-2 rounded-full border border-gefinc-danger/40 px-2 py-0.5 text-micro font-bold uppercase text-gefinc-danger">
                          Negativo
                        </span>
                      }
                    </td>
                    <td class="financial-value px-2 py-3 xl:px-3 text-right">{{ money(row.openingBalance) }}</td>
                    <td class="financial-value px-2 py-3 xl:px-3 text-right text-gefinc-primary">{{ money(row.expectedIncome) }}</td>
                    <td class="financial-value px-2 py-3 xl:px-3 text-right">{{ money(row.expectedExpense) }}</td>
                    <td class="financial-value px-2 py-3 xl:px-3 text-right">{{ money(row.goalDeposits) }}</td>
                    <td class="financial-value px-2 py-3 xl:px-3 text-right">{{ money(row.goalWithdrawals) }}</td>
                    <td class="financial-value px-2 py-3 xl:px-3 text-right" [class.text-gefinc-danger]="isNegative(row)">
                      {{ money(row.residual) }}
                    </td>
                    <td
                      class="financial-value px-2 py-3 xl:px-3 text-right font-semibold"
                      [class.text-gefinc-danger]="isNegativeValue(row.projectedEndBalance)"
                      [attr.data-negative]="isNegativeValue(row.projectedEndBalance)"
                    >
                      {{ money(row.projectedEndBalance) }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
    </section>
  `,
})
export class CashflowPage {
  private readonly api = inject(InvoicesApi);
  private readonly notices = inject(NoticeService);
  private readonly holderView = inject(HolderViewService);
  protected readonly viewport = inject(Viewport);

  protected readonly from = signal(currentMonth());
  protected readonly rows = signal<CashflowMonth[]>([]);
  protected readonly daily = signal<CashflowDaily | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  /** O erro é falta de conexão (e não uma falha do servidor): a tela mostra o aviso de "Sem conexão". */
  protected readonly offline = signal(false);

  protected readonly monthlyChartPoints = computed<CashflowChartPoint[]>(() =>
    this.rows().map((r) => ({ label: monthLabelBR(r.month), value: Number(r.projectedEndBalance) })),
  );

  protected readonly dailyChartPoints = computed<CashflowChartPoint[]>(() =>
    (this.daily()?.days ?? []).map((d) => ({ label: this.shortDate(d.date), value: Number(d.projectedBalance) })),
  );

  /** Só o mês atual e os futuros são projeção: meses passados mostram o saldo realizado. */
  private readonly projectedRows = computed(() => this.rows().filter((r) => !this.isPast(r.month)));

  protected readonly lowestMonthly = computed<CashflowMonth | null>(() => {
    const list = this.projectedRows();
    if (list.length === 0) {
      return null;
    }
    return list.reduce(
      (min, item) => (Number(item.projectedEndBalance) < Number(min.projectedEndBalance) ? item : min),
      list[0],
    );
  });

  protected readonly negativeMonthsCount = computed(
    () => this.projectedRows().filter((r) => this.isNegativeValue(r.projectedEndBalance)).length,
  );

  protected readonly negativeDaysCount = computed(
    () => (this.daily()?.days ?? []).filter((d) => this.isNegativeValue(d.projectedBalance)).length,
  );

  /** Dias com movimentação prevista ou saldo projetado negativo (evita listar 30 dias idênticos). */
  protected readonly dailyHighlights = computed<CashflowDay[]>(() =>
    (this.daily()?.days ?? []).filter(
      (d) => !this.isZero(d.income) || !this.isZero(d.expense) || this.isNegativeValue(d.projectedBalance),
    ),
  );

  constructor() {
    effect(() => {
      this.from();
      this.holderView.effective();
      untracked(() => this.load());
    });
    effect(() => {
      if (this.notices.dataChangedCount() > 0) {
        untracked(() => this.load());
      }
    });
  }

  protected load(): void {
    const month = this.from();
    const holderType = this.holderView.effective();
    this.loading.set(true);
    this.error.set(null);
    this.daily.set(null);
    this.api.cashflow(month, CASHFLOW_MONTHS, holderType).subscribe({
      next: (rows) => {
        this.rows.set(rows);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        const problem = toProblem(e);
        this.error.set(messageFor(problem));
        this.offline.set(isOfflineProblem(problem));
        this.loading.set(false);
      },
    });
    this.api.cashflowDaily(month, holderType).subscribe({
      next: (daily) => this.daily.set(daily),
      error: () => this.daily.set(null),
    });
  }

  /** Cópias locais antigas (app) não trazem os campos de metas: `undefined` vale zero. */
  protected money(value: string | undefined): string {
    return formatBRL(value ?? '0.00');
  }

  protected label(month: string): string {
    return monthLabelBR(month);
  }

  protected shortDate(isoDate: string): string {
    const [, m, d] = isoDate.split('-');
    return `${d}/${m}`;
  }

  protected isPast(month: string): boolean {
    return month < currentMonth();
  }

  protected isNegative(row: CashflowMonth): boolean {
    return row.residual.startsWith('-');
  }

  protected isNegativeValue(value: string): boolean {
    return value.startsWith('-');
  }

  protected isZero(value: string): boolean {
    return Number(value) === 0;
  }
}
