import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { Balances, BudgetsSummary, Dashboard, DashboardHistoryPoint } from '@gefinc/core-models';
import { BalancesApi, BudgetsApi, DASHBOARD_HISTORY_MONTHS, DATA_FRESHNESS, DashboardApi, HolderViewService, NoticeService, ReferenceData, SkippedContributionAlert, formatSyncedAt, isOfflineProblem, messageFor, toProblem } from '../api';
import { budgetProgressWidth, budgetStatusLabel } from '../budgets/budget-status';
import { formatGoalPercent, goalPaceLabel, goalProgressWidth } from '../goals/goal-pace';
import { BalancePanel } from '../balances/balance-panel';
import { CardBars } from '../charts/card-bars';
import { HistoryChart } from '../charts/history-chart';
import { HolderSwitch } from '../holder-switch/holder-switch';
import { ExportButton } from '../export/export-button';
import type { ExportContext } from '../export/export-sheet';
import { Icon } from '../icons/icon';
import { CategoryDonut } from '../charts/category-donut';
import { ChartSlice } from '../charts/chart-slice';
import { APP_PATHS } from '../layout/app-paths';
import { Sheet } from '../layout/sheet';
import { MonthPicker } from '../month-picker/month-picker';
import { PurchaseSimulator } from '../simulations/purchase-simulator';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { Viewport } from '../viewport/viewport';
import { currentMonth, formatBRL, fromCents, toCents } from '@gefinc/utils';

const CARD_COLORS = ['#00b4d8', '#7c3aed', '#00e599', '#f59e0b', '#f43f5e'];

/** Painel: saldo das contas (global, até hoje) e, por data de vencimento do mês, indicadores, gastos e receitas por categoria e distribuição por cartão e crediário (FR-029, FR-030). */
@Component({
  selector: 'gef-dashboard-page',
  imports: [BalancePanel, ExportButton, HistoryChart, HolderSwitch, Icon, CardBars, CategoryDonut, EmptyView, ErrorView, LoadingView, MonthPicker, PurchaseSimulator, RouterLink, Sheet],
  template: `
    <section class="space-y-6">
      <header class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <h1 class="text-title-lg font-bold">Painel do mês</h1>
        <gef-month-picker [(value)]="month" />
        <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          <gef-holder-switch />
          <div class="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-2">
            @defer (on idle) {
              <gef-export-button class="w-full sm:w-auto" [context]="exportContext()" />
            } @placeholder {
              <button
                type="button"
                class="gef-btn-secondary flex w-full items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:w-auto sm:gap-2 sm:px-4"
                disabled
              >
                Exportar
              </button>
            } @error {
              <button
                type="button"
                class="gef-btn-secondary flex w-full items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:w-auto sm:gap-2 sm:px-4"
                data-testid="export-load-error"
                (click)="reloadPage()"
              >
                Exportar: tentar de novo
              </button>
            }
            <button
              type="button"
              class="gef-btn-secondary flex w-full items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:w-auto sm:gap-2 sm:px-4"
              data-testid="open-simulator-btn"
              (click)="simulatorOpen.set(true)"
            >
              <gef-icon name="calculator" [size]="18" />Simular compra
            </button>
          </div>
        </div>
      </header>

      @if (balancesLoading()) {
        <div role="status" aria-live="polite">
          <div class="gef-skeleton h-28" aria-hidden="true"></div>
          <span class="sr-only">Carregando o saldo…</span>
        </div>
      } @else if (balancesError()) {
        <div class="gef-alert-error flex flex-wrap items-center justify-between gap-3" role="alert" data-testid="balances-error">
          <span>{{ balancesError() }}</span>
          <button type="button" class="gef-btn-secondary" (click)="loadBalances()">Tentar novamente</button>
        </div>
      } @else if (balances(); as b) {
        <gef-balance-panel [data]="b" [accounts]="accounts()" />
      }

      <section class="space-y-3" aria-labelledby="month-heading">
        <h2 id="month-heading" class="text-title-md font-semibold">Neste mês</h2>
        @if (loading()) {
          <gef-loading variant="cards" message="Carregando o painel…" />
        } @else if (error()) {
          <gef-error [message]="error()!" [variant]="offline() ? 'offline' : 'error'" (retry)="load()" />
        } @else if (data(); as d) {
          @if (isEmpty(d)) {
            <gef-empty icon="dashboard" [title]="emptyTitle()" [hint]="emptyHint()">
              <a class="gef-btn-secondary inline-block" [routerLink]="paths.transactions">Ir para lançamentos</a>
            </gef-empty>
          } @else {
            <!-- Os dois totais do mês vêm antes e em destaque; os quatro indicadores abaixo detalham o que já foi ou falta. -->
            <div class="grid grid-cols-2 gap-2">
              <div class="gef-card border-gefinc-primary/50 bg-gefinc-primary/10 p-3 sm:p-4" data-indicator="total-income">
                <p class="flex items-center gap-1.5 text-caption font-semibold sm:text-body-base"><gef-icon class="text-gefinc-primary" name="arrow-up" [size]="16" />Receitas do mês</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-primary sm:text-title-lg">{{ money(d.totalIncome) }}</p>
                @if (d.comparison; as cmp) {
                  @if (cmp.incomeDeltaPercent !== undefined && cmp.incomeDeltaPercent !== null) {
                    <p
                      class="mt-1 text-caption font-semibold"
                      data-testid="income-delta"
                      [class.text-gefinc-primary]="cmp.incomeDeltaPercent >= 0"
                      [class.text-gefinc-danger]="cmp.incomeDeltaPercent < 0"
                    >
                      {{ formatDelta(cmp.incomeDeltaPercent) }} vs mês anterior
                    </p>
                  }
                }
              </div>
              <div class="gef-card border-gefinc-danger/50 bg-gefinc-danger/10 p-3 sm:p-4" data-indicator="total-month">
                <p class="flex items-center gap-1.5 text-caption font-semibold sm:text-body-base"><gef-icon class="text-gefinc-danger" name="arrow-down" [size]="16" />Despesas do mês</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-danger sm:text-title-lg">{{ money(d.totalMonth) }}</p>
                @if (d.comparison; as cmp) {
                  @if (cmp.expenseDeltaPercent !== undefined && cmp.expenseDeltaPercent !== null) {
                    <p
                      class="mt-1 text-caption font-semibold"
                      data-testid="expense-delta"
                      [class.text-gefinc-danger]="cmp.expenseDeltaPercent > 0"
                      [class.text-gefinc-primary]="cmp.expenseDeltaPercent <= 0"
                    >
                      {{ formatDelta(cmp.expenseDeltaPercent) }} vs mês anterior
                    </p>
                  }
                }
              </div>
            </div>
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div class="gef-kpi gef-card p-3" data-indicator="to-due">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="clock" [size]="14" />A pagar</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-warning">{{ money(d.totalToDue) }}</p>
              </div>
              <div class="gef-kpi gef-card p-3" data-indicator="paid">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="check" [size]="14" />Pago</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-primary">{{ money(d.totalPaid) }}</p>
              </div>
              <div class="gef-kpi gef-card p-3" [class.border-gefinc-danger]="d.overdueTotal !== '0.00'" data-indicator="overdue">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="alert" [size]="14" />Atrasado</p>
                <p class="financial-value text-title-md font-extrabold" [class.text-gefinc-danger]="d.overdueTotal !== '0.00'">{{ money(d.overdueTotal) }}</p>
              </div>
              <div class="gef-kpi gef-card p-3" data-indicator="to-receive">
                <p class="flex items-center gap-1.5 text-caption text-gefinc-muted"><gef-icon name="arrow-up" [size]="14" />A receber</p>
                <p class="financial-value text-title-md font-extrabold">{{ money(toReceive(d)) }}</p>
              </div>
            </div>

            @if (d.interHolderTransfers; as inter) {
              <div class="gef-card p-4" data-testid="inter-holder-transfers">
                <h3 class="text-body-base font-semibold">Transferências entre PF e PJ</h3>
                <dl class="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <dt class="text-caption text-gefinc-muted">
                      {{ holderView.effective() === 'PJ' ? 'Aportes da PF' : 'Recebido da PJ (pró-labore)' }}
                    </dt>
                    <dd class="financial-value text-title-sm font-bold text-gefinc-primary">{{ money(inter.inflow) }}</dd>
                  </div>
                  <div>
                    <dt class="text-caption text-gefinc-muted">
                      {{ holderView.effective() === 'PJ' ? 'Retiradas para PF (pró-labore)' : 'Enviado para PJ (aporte)' }}
                    </dt>
                    <dd class="financial-value text-title-sm font-bold">{{ money(inter.outflow) }}</dd>
                  </div>
                  <div>
                    <dt class="text-caption text-gefinc-muted">Saldo líquido inter-titular</dt>
                    <dd
                      class="financial-value text-title-sm font-bold"
                      [class.text-gefinc-primary]="!inter.net.startsWith('-') && inter.net !== '0.00'"
                      [class.text-gefinc-danger]="inter.net.startsWith('-')"
                    >
                      {{ money(inter.net) }}
                    </dd>
                  </div>
                </dl>
              </div>
            }

            @if (d.incomeCommitment; as ic) {
              @if (ic.committedAmount !== '0.00' || d.totalIncome !== '0.00') {
                <div class="gef-card space-y-3 p-4" data-testid="income-commitment">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <h3 class="text-body-base font-semibold">Comprometimento de renda</h3>
                    @if (ic.commitmentRatio !== undefined && ic.commitmentRatio !== null) {
                      <span
                        data-testid="commitment-badge"
                        class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-caption font-semibold"
                        [class.border-gefinc-primary/40]="commitmentHealth(ic.commitmentRatio) === 'healthy'"
                        [class.text-gefinc-primary]="commitmentHealth(ic.commitmentRatio) === 'healthy'"
                        [class.border-gefinc-warning/40]="commitmentHealth(ic.commitmentRatio) === 'warning'"
                        [class.text-gefinc-warning]="commitmentHealth(ic.commitmentRatio) === 'warning'"
                        [class.border-gefinc-danger/40]="commitmentHealth(ic.commitmentRatio) === 'danger'"
                        [class.bg-gefinc-danger/10]="commitmentHealth(ic.commitmentRatio) === 'danger'"
                        [class.text-gefinc-danger]="commitmentHealth(ic.commitmentRatio) === 'danger'"
                      >
                        {{ formatPercent(ic.commitmentRatio) }} · {{ commitmentLabel(ic.commitmentRatio) }}
                      </span>
                    }
                  </div>
                  @if (ic.commitmentRatio !== undefined && ic.commitmentRatio !== null) {
                    <div class="h-2 w-full overflow-hidden rounded-full bg-gefinc-border" aria-hidden="true">
                      <div
                        class="h-full rounded-full transition-all"
                        [style.width.%]="clampPercent(ic.commitmentRatio)"
                        [class.bg-gefinc-primary]="commitmentHealth(ic.commitmentRatio) === 'healthy'"
                        [class.bg-gefinc-warning]="commitmentHealth(ic.commitmentRatio) === 'warning'"
                        [class.bg-gefinc-danger]="commitmentHealth(ic.commitmentRatio) === 'danger'"
                      ></div>
                    </div>
                  }
                  <dl class="grid grid-cols-2 gap-3 text-body-base sm:grid-cols-4">
                    <div>
                      <dt class="text-caption text-gefinc-muted">Fixas</dt>
                      <dd class="financial-value font-semibold">{{ money(ic.fixedAmount) }}</dd>
                    </div>
                    <div>
                      <dt class="text-caption text-gefinc-muted">Parceladas</dt>
                      <dd class="financial-value font-semibold">{{ money(ic.installmentAmount) }}</dd>
                    </div>
                    <div>
                      <dt class="text-caption text-gefinc-muted">Margem livre</dt>
                      <dd
                        class="financial-value font-semibold"
                        [class.text-gefinc-primary]="!ic.freeMargin.startsWith('-') && ic.freeMargin !== '0.00'"
                        [class.text-gefinc-danger]="ic.freeMargin.startsWith('-')"
                      >
                        {{ money(ic.freeMargin) }}
                      </dd>
                    </div>
                    <div>
                      <dt class="text-caption text-gefinc-muted">Taxa de poupança</dt>
                      <dd
                        class="financial-value font-semibold"
                        [class.text-gefinc-primary]="(ic.savingsRate ?? 0) > 0"
                        [class.text-gefinc-danger]="(ic.savingsRate ?? 0) < 0"
                      >
                        {{ ic.savingsRate !== undefined && ic.savingsRate !== null ? formatPercent(ic.savingsRate) : '—' }}
                      </dd>
                    </div>
                  </dl>
                </div>
              }
            }


              <!-- Primeira linha: gastos e receitas; segunda: cartão e crediário. Card sem dados não aparece e o par ocupa a linha toda. -->
              <div class="grid gap-6 lg:grid-cols-2">
                @if (categorySlices().length > 0) {
                  <div class="gef-card p-4" [class]="incomeSlices().length > 0 ? '' : 'lg:col-span-2'">
                    <h2 class="mb-3 text-title-md font-semibold">Gastos por categoria</h2>
                    @defer (on viewport) {
                      <gef-category-donut [slices]="categorySlices()" />
                    } @placeholder {
                      <div class="h-48 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
                    } @error {
                      <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
                    }
                  </div>
                }
                @if (incomeSlices().length > 0) {
                  <div class="gef-card p-4" [class]="categorySlices().length > 0 ? '' : 'lg:col-span-2'">
                    <h2 class="mb-3 text-title-md font-semibold">Receitas por categoria</h2>
                    @defer (on viewport) {
                      <gef-category-donut [slices]="incomeSlices()" summaryPrefix="Receitas por categoria" listLabel="Legenda do gráfico de receitas por categoria" />
                    } @placeholder {
                      <div class="h-48 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
                    } @error {
                      <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
                    }
                  </div>
                }
                @if (cardSlices().length > 0) {
                  <div class="gef-card p-4" [class]="storeCreditSlices().length > 0 ? '' : 'lg:col-span-2'">
                    <h2 class="mb-3 text-title-md font-semibold">Distribuição por cartão</h2>
                    @defer (on viewport) {
                      <gef-card-bars [slices]="cardSlices()" />
                    } @placeholder {
                      <div class="h-32 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
                    } @error {
                      <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
                    }
                  </div>
                }
                @if (storeCreditSlices().length > 0) {
                  <div class="gef-card p-4" [class]="cardSlices().length > 0 ? '' : 'lg:col-span-2'">
                    <h2 class="mb-3 text-title-md font-semibold">Distribuição por crediário</h2>
                    @defer (on viewport) {
                      <gef-card-bars
                        [slices]="storeCreditSlices()"
                        listLabel="Legenda do gráfico por crediário"
                        totalLabel="Total nos crediários"
                        barAriaSuffix="do total em crediários"
                        defaultIcon="shopping-bag"
                        defaultTileTone="text-gefinc-secondary"
                        testId="store-credit-share"
                      />
                    } @placeholder {
                      <div class="h-32 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
                    } @error {
                      <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
                    }
                  </div>
                }
              </div>
          }
        }

        @if (budgets(); as bud) {
          @if (bud.items.length > 0) {
            <div class="gef-card space-y-3 p-4" data-testid="dashboard-budgets">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <h2 class="text-title-md font-semibold">Orçamentos do mês</h2>
                  <span
                    class="inline-flex items-center rounded-full border px-2 py-0.5 text-caption font-semibold"
                    [attr.data-status]="bud.status"
                    [class.border-gefinc-primary/40]="bud.status === 'OK'"
                    [class.text-gefinc-primary]="bud.status === 'OK'"
                    [class.border-gefinc-warning/40]="bud.status === 'WARNING'"
                    [class.text-gefinc-warning]="bud.status === 'WARNING'"
                    [class.border-gefinc-danger/40]="bud.status === 'EXCEEDED'"
                    [class.bg-gefinc-danger/10]="bud.status === 'EXCEEDED'"
                    [class.text-gefinc-danger]="bud.status === 'EXCEEDED'"
                  >
                    {{ formatPercent(bud.usagePercent) }} · {{ budgetLabel(bud.status) }}
                  </span>
                </div>
                <a class="text-caption font-semibold text-gefinc-primary hover:underline" [routerLink]="paths.budgets ?? '/budgets'">
                  Gerenciar
                </a>
              </div>

              <div class="flex flex-wrap items-baseline justify-between gap-2 text-caption text-gefinc-muted">
                <span>
                  Gasto: <strong class="financial-value text-gefinc-text">{{ money(bud.totalSpent) }}</strong> de
                  <span class="financial-value">{{ money(bud.totalBudgeted) }}</span>
                </span>
                @if (bud.totalRemaining.startsWith('-')) {
                  <span class="font-semibold text-gefinc-danger">
                    Excedido em {{ money(bud.totalRemaining.replace('-', '')) }}
                  </span>
                } @else {
                  <span class="font-semibold text-gefinc-primary">
                    Disponível: {{ money(bud.totalRemaining) }}
                  </span>
                }
              </div>

              <ul class="space-y-2.5">
                @for (item of bud.items; track item.categoryId) {
                  <li class="space-y-1" [attr.data-dashboard-budget]="item.categoryId">
                    <div class="flex items-center justify-between gap-2 text-caption">
                      <span class="flex min-w-0 items-center gap-2">
                        <span class="h-2.5 w-2.5 shrink-0 rounded-full" [style.background]="item.colorHex" aria-hidden="true"></span>
                        <span class="truncate font-medium">{{ item.categoryName }}</span>
                      </span>
                      <span class="shrink-0 financial-value">
                        {{ money(item.spentAmount) }} / {{ money(item.limitAmount) }}
                        <span
                          class="ml-1 font-semibold"
                          [class.text-gefinc-primary]="item.status === 'OK'"
                          [class.text-gefinc-warning]="item.status === 'WARNING'"
                          [class.text-gefinc-danger]="item.status === 'EXCEEDED'"
                        >
                          ({{ formatPercent(item.usagePercent) }})
                        </span>
                      </span>
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-gefinc-border/60" aria-hidden="true">
                      <div
                        class="h-full rounded-full transition-all"
                        [style.width.%]="budgetBarWidth(item.usagePercent)"
                        [class.bg-gefinc-primary-fill]="item.status === 'OK'"
                        [class.bg-gefinc-warning]="item.status === 'WARNING'"
                        [class.bg-gefinc-danger]="item.status === 'EXCEEDED'"
                      ></div>
                    </div>
                  </li>
                }
              </ul>
            </div>
          }
        }

        @if (data()?.goalsSummary; as gs) {
          @if (gs.activeCount > 0) {
            <div class="gef-card space-y-3 p-4" data-testid="dashboard-goals">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <h2 class="text-title-md font-semibold">Metas e Reservas</h2>
                  <span
                    class="inline-flex items-center rounded-full border border-gefinc-primary/40 px-2 py-0.5 text-caption font-semibold text-gefinc-primary"
                  >
                    {{ goalPercent(gs.overallProgressPercent) }}
                  </span>
                </div>
                <a class="text-caption font-semibold text-gefinc-primary hover:underline" [routerLink]="paths.goals ?? '/goals'">
                  Ver metas
                </a>
              </div>

              <div class="flex flex-wrap items-baseline justify-between gap-2 text-caption text-gefinc-muted">
                <span>
                  Acumulado: <strong class="financial-value text-gefinc-text">{{ money(gs.totalSaved) }}</strong> de
                  <span class="financial-value">{{ money(gs.totalTarget) }}</span>
                </span>
                <span>{{ gs.activeCount }} {{ gs.activeCount === 1 ? 'meta ativa' : 'metas ativas' }}</span>
              </div>

              <ul class="space-y-2.5">
                @for (goal of gs.topGoals; track goal.id) {
                  <li class="space-y-1" [attr.data-dashboard-goal]="goal.id">
                    <div class="flex items-center gap-2 text-caption">
                      <gef-icon
                        class="shrink-0"
                        [name]="goal.icon"
                        [size]="14"
                        [style.color]="goal.colorHex ?? null"
                        [class.text-gefinc-primary]="!goal.colorHex"
                      />
                      <span class="min-w-0 flex-1 truncate font-medium">{{ goal.name }}</span>
                      <span class="shrink-0 financial-value font-semibold text-gefinc-primary">
                        {{ goalPercent(goal.progressPercent) }}
                      </span>
                    </div>
                    <div class="flex flex-wrap items-baseline gap-x-2 text-caption">
                      @if (goal.paceStatus; as pace) {
                        <span
                          class="font-semibold"
                          [class.text-gefinc-primary]="pace === 'AHEAD' || pace === 'ON_TRACK' || pace === 'COMPLETED'"
                          [class.text-gefinc-warning]="pace === 'BEHIND'"
                          [class.text-gefinc-danger]="pace === 'OVERDUE'"
                        >
                          {{ goalPace(pace) }}
                        </span>
                      }
                      <span class="ml-auto whitespace-nowrap financial-value">
                        {{ money(goal.currentAmount) }} / {{ money(goal.targetAmount) }}
                      </span>
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-gefinc-border/60" aria-hidden="true">
                      <div
                        class="h-full rounded-full transition-all"
                        [style.width.%]="goalBarWidth(goal.progressPercent)"
                        [style.background]="goal.colorHex ?? null"
                        [class.bg-gefinc-primary-fill]="!goal.colorHex"
                      ></div>
                    </div>
                  </li>
                }
              </ul>
            </div>
          }
        }

        @if (hasHistoryData()) {
          <div class="gef-card space-y-3 p-4" data-testid="dashboard-history">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-title-md font-semibold">Evolução histórica</h2>
              <div
                role="radiogroup"
                aria-label="Período do histórico"
                class="inline-flex items-center rounded-xl border border-gefinc-border bg-gefinc-surface p-0.5 text-caption font-semibold"
              >
                @for (n of [6, 12]; track n) {
                  <button
                    type="button"
                    role="radio"
                    [attr.aria-checked]="historyMonths() === n"
                    [attr.data-history-months]="n"
                    (click)="historyMonths.set(n)"
                    class="min-h-7 rounded-lg px-2.5 py-0.5 transition-colors"
                    [class.bg-gefinc-primary-fill]="historyMonths() === n"
                    [class.text-gefinc-on-accent]="historyMonths() === n"
                    [class.text-gefinc-muted]="historyMonths() !== n"
                  >
                    {{ n }} meses
                  </button>
                }
              </div>
            </div>
            @defer (on viewport) {
              <gef-history-chart [points]="history()" [compact]="viewport.compact()" />
            } @placeholder {
              <div class="h-48 rounded-lg bg-gefinc-border/70" data-testid="chart-placeholder" aria-hidden="true"></div>
            } @error {
              <gef-error message="Não foi possível carregar o gráfico." (retry)="reloadPage()" />
            }
          </div>
        }
      </section>

      <gef-sheet heading="Simular compra" [open]="simulatorOpen()" (closed)="simulatorOpen.set(false)">
        @if (simulatorOpen()) {
          @defer {
            <gef-purchase-simulator [compact]="viewport.compact()" (registered)="simulatorOpen.set(false)" />
          } @placeholder {
            <div class="gef-skeleton h-48" aria-hidden="true"></div>
          }
        }
      </gef-sheet>
    </section>
  `,
})
export class DashboardPage {
  private readonly api = inject(DashboardApi);
  private readonly balancesApi = inject(BalancesApi);
  private readonly budgetsApi = inject(BudgetsApi);
  private readonly notices = inject(NoticeService);
  private readonly reference = inject(ReferenceData);
  protected readonly holderView = inject(HolderViewService);
  protected readonly viewport = inject(Viewport);
  private readonly freshness = inject(DATA_FRESHNESS);
  private readonly document = inject(DOCUMENT);
  protected readonly paths = inject(APP_PATHS);
  private readonly skippedAlert = inject(SkippedContributionAlert);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly month = signal(currentMonth());
  protected readonly simulatorOpen = signal(false);
  protected readonly exportContext = computed<ExportContext>(() => ({ month: this.month(), holderType: this.holderView.effective(), format: 'pdf' }));
  protected readonly budgets = signal<BudgetsSummary | null>(null);
  protected readonly historyMonths = signal(DASHBOARD_HISTORY_MONTHS);
  protected readonly history = signal<DashboardHistoryPoint[]>([]);
  protected readonly hasHistoryData = computed(() =>
    this.history().some((p) => p.income !== '0.00' || p.expense !== '0.00'),
  );
  protected readonly data = signal<Dashboard | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  /** O erro é falta de conexão (e não uma falha do servidor): a tela mostra o aviso de "Sem conexão". */
  protected readonly offline = signal(false);
  /** De quando são os dados do mês, se vieram da cópia local do aparelho (`null`: do servidor). */
  private readonly staleAt = signal<Date | null>(null);
  protected readonly emptyTitle = computed(() => {
    const since = this.staleAt();
    return since ? `Sem lançamentos na última sincronização (${formatSyncedAt(since)})` : 'Sem lançamentos neste mês';
  });
  protected readonly emptyHint = computed(() =>
    this.staleAt()
      ? 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.'
      : 'Cadastre uma receita ou despesa para ver os indicadores e os gráficos.',
  );

  /** Saldo das contas: carga própria, para a falha dele não apagar o painel do mês (e vice-versa). */
  protected readonly balances = signal<Balances | null>(null);
  protected readonly balancesLoading = signal(true);
  protected readonly balancesError = signal<string | null>(null);
  protected readonly accounts = this.reference.accounts;

  protected readonly categorySlices = computed<ChartSlice[]>(() =>
    (this.data()?.byCategory ?? []).map((c) => ({ label: c.name, value: c.amount, color: c.colorHex })),
  );
  protected readonly incomeSlices = computed<ChartSlice[]>(() =>
    (this.data()?.byIncomeCategory ?? []).map((c) => ({ label: c.name, value: c.amount, color: c.colorHex })),
  );
  protected readonly cardSlices = computed<ChartSlice[]>(() =>
    (this.data()?.byCard ?? []).map((c, i) => {
      const account = this.reference.account(c.accountId);
      return {
        label: c.name,
        value: c.amount,
        color: CARD_COLORS[i % CARD_COLORS.length],
        icon: account?.icon ?? 'card',
        colorHex: account?.colorHex ?? null,
      };
    }),
  );
  protected readonly storeCreditSlices = computed<ChartSlice[]>(() =>
    (this.data()?.byStoreCredit ?? []).map((c, i) => {
      const account = this.reference.account(c.accountId);
      return {
        label: c.name,
        value: c.amount,
        color: CARD_COLORS[i % CARD_COLORS.length],
        icon: account?.icon ?? 'shopping-bag',
        colorHex: account?.colorHex ?? null,
      };
    }),
  );

  constructor() {
    this.reference.refresh();
    this.checkSkippedContributions();
    effect(() => {
      this.holderView.effective();
      untracked(() => this.loadBalances());
    });
    effect(() => {
      this.month();
      this.holderView.effective();
      untracked(() => this.load());
    });
    effect(() => {
      this.month();
      this.historyMonths();
      this.holderView.effective();
      untracked(() => this.loadHistory());
    });
    effect(() => {
      this.month();
      untracked(() => this.loadBudgets());
    });
    // Operações pendentes enviadas (app móvel): recarrega o painel e o saldo com os valores atuais.
    effect(() => {
      if (this.notices.dataChangedCount() > 0) {
        untracked(() => {
          this.load();
          this.loadBalances();
          this.loadHistory();
          this.loadBudgets();
          // A abertura pode ter vindo da cópia antiga, sem o aviso.
          this.checkSkippedContributions();
        });
      }
    });
  }

  private checkSkippedContributions(): void {
    this.skippedAlert.check().pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
  }

  protected loadBalances(): void {
    this.balancesLoading.set(this.balances() === null);
    this.balancesError.set(null);
    this.balancesApi.get(this.holderView.effective()).subscribe({
      next: (balances) => {
        this.balances.set(balances);
        this.balancesLoading.set(false);
      },
      error: (e: unknown) => {
        this.balancesError.set(messageFor(toProblem(e)));
        this.balancesLoading.set(false);
      },
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.dashboard(this.month(), this.holderView.effective()).subscribe({
      next: (data) => {
        this.data.set(data);
        this.staleAt.set(this.freshness());
        this.loading.set(false);
      },
      error: (e: unknown) => {
        const problem = toProblem(e);
        this.error.set(messageFor(problem));
        this.offline.set(isOfflineProblem(problem));
        this.loading.set(false);
      },
    });
  }

  /**
   * "Tentar novamente" dos gráficos: o Angular guarda a falha do `@defer` por template (não por instância), então
   * recriar o bloco não refaz o carregamento. Recarregar a tela é o caminho seguro: refaz o pedido do trecho de
   * código e os dados vêm do servidor (a fila de pendências do app móvel fica em armazenamento persistente).
   */
  protected reloadPage(): void {
    this.document.defaultView?.location.reload();
  }

  protected isEmpty(d: Dashboard): boolean {
    const hasInterHolder =
      d.interHolderTransfers != null &&
      (d.interHolderTransfers.inflow !== '0.00' || d.interHolderTransfers.outflow !== '0.00');
    return (
      !hasInterHolder &&
      d.totalMonth === '0.00' &&
      d.totalPaid === '0.00' &&
      d.totalIncome === '0.00' &&
      d.byCategory.length === 0
    );
  }

  /** Receitas do mês que ainda não foram recebidas. */
  protected toReceive(d: Dashboard): string {
    return fromCents(toCents(d.totalIncome) - toCents(d.totalReceived));
  }

  protected loadBudgets(): void {
    this.budgetsApi.get(this.month()).subscribe({
      next: (summary) => this.budgets.set(summary),
      error: () => this.budgets.set(null),
    });
  }

  protected budgetLabel(status: BudgetsSummary['status']): string {
    return budgetStatusLabel(status);
  }

  protected budgetBarWidth(pct: number): number {
    return budgetProgressWidth(pct);
  }

  protected goalBarWidth(pct: number): number {
    return goalProgressWidth(pct);
  }

  protected goalPercent(pct: number): string {
    return formatGoalPercent(pct);
  }

  protected goalPace = goalPaceLabel;

  protected loadHistory(): void {
    this.api.history(this.historyMonths(), this.month(), this.holderView.effective()).subscribe({
      next: (points) => this.history.set(points),
      error: () => this.history.set([]),
    });
  }

  protected formatDelta(value: number): string {
    const sign = value > 0 ? '+' : '';
    return `${sign}${value.toFixed(1).replace('.', ',')}%`;
  }

  protected formatPercent(value: number): string {
    return `${value.toFixed(1).replace('.', ',')}%`;
  }

  protected clampPercent(value: number): number {
    return Math.max(0, Math.min(100, value));
  }

  protected commitmentHealth(ratio: number): 'healthy' | 'warning' | 'danger' {
    if (ratio <= 50) return 'healthy';
    if (ratio <= 70) return 'warning';
    return 'danger';
  }

  protected commitmentLabel(ratio: number): string {
    if (ratio <= 50) return 'Saudável';
    if (ratio <= 70) return 'Atenção';
    return 'Alto';
  }

  protected money(value: string): string {
    return formatBRL(value);
  }
}
