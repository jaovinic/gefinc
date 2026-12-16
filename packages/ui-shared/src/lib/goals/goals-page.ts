import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type WritableSignal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import type {
  Account,
  AccountIcon,
  Goal,
  GoalContribution,
  GoalContributionInput,
  GoalInput,
  GoalPatch,
  GoalSkippedContribution,
  GoalStatus,
  GoalsSummary,
} from '@gefinc/core-models';
import { ERROR_CODES } from '@gefinc/core-models';
import { compareMoney, formatBRL, isoToBR, todayIso } from '@gefinc/utils';
import { ActionMenu, type ActionMenuItem } from '../action-menu/action-menu';
import { IconPicker } from '../accounts/icon-picker';
import {
  DATA_FRESHNESS,
  GoalsApi,
  NoticeService,
  ReferenceData,
  formatSyncedAt,
  isOfflineProblem,
  messageFor,
  toProblem,
  type ApiProblem,
} from '../api';
import { ColorSwatch } from '../color-swatch/color-swatch';
import { DateField } from '../date-field/date-field';
import { Icon } from '../icons/icon';
import { ConfirmDialog } from '../layout/confirm-dialog';
import { Sheet } from '../layout/sheet';
import { MoneyInput } from '../money-input/money-input';
import { Select, type SelectOption } from '../select/select';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { autoSavedMessage } from './auto-contribution';
import { AutoContributionCard } from './auto-contribution-card';
import { AutoContributionSheet } from './auto-contribution-sheet';
import { fieldFeedback } from './field-feedback';
import { formatGoalPercent, goalPaceLabel, goalProgressWidth } from './goal-pace';
import { serverTodayIso } from './server-today';

function positiveAmount(control: AbstractControl): ValidationErrors | null {
  const value = control.value as string | null;
  return !value || !/[1-9]/.test(value) ? { positive: true } : null;
}

function holdsBalance(account: Account): boolean {
  return account.type === 'CHECKING' || account.type === 'CASH';
}

/** Numa repetição o saldo não muda: avisar evita que um segundo aporte intencional pareça feito. */
function contributionMessage(mode: 'deposit' | 'withdraw', replayed: boolean): string {
  const noun = mode === 'deposit' ? 'aporte' : 'resgate';
  if (replayed) {
    return `Este ${noun} já havia sido registrado; nada foi lançado de novo. Para outro igual, registre novamente.`;
  }
  return mode === 'deposit' ? 'Aporte registrado.' : 'Resgate registrado.';
}

function newIdempotencyKey(): string | undefined {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : undefined;
}

type GoalField = 'name' | 'targetAmount' | 'initialAmount' | 'targetDate' | 'icon' | 'colorHex';
type ContributionField = 'amount' | 'accountId' | 'note';

function isPositive(value: string | undefined): boolean {
  return !!value && compareMoney(value, '0.00') > 0;
}

function isWithdrawal(entry: GoalContribution): boolean {
  return entry.amount.startsWith('-');
}

/** Movimentação que nunca passou por conta (saldo inicial ou anotação anterior): excluir não mexe em conta. */
function hasNoAccount(entry: GoalContribution): boolean {
  return entry.funding === 'EXTERNAL' || !entry.accountId;
}

/**
 * Resposta definitiva (4xx): a mesma chave repetiria o erro guardado. Sem resposta, com falha do servidor,
 * ainda em processamento ou recusado antes de chegar à operação (401, 429), o reenvio precisa da mesma
 * chave para não duplicar a operação.
 */
function isDefinitiveRefusal(problem: ApiProblem): boolean {
  const refusedBeforeRunning = problem.status === 401 || problem.status === 429;
  return (
    problem.status >= 400 && problem.status < 500 && !refusedBeforeRunning && problem.code !== 'IDEMPOTENCY_IN_PROGRESS'
  );
}

const CURRENT_TAB = '.gef-seg-btn[aria-pressed="true"]';

/**
 * Metas financeiras e Caixinhas / Reservas: criação, edição, conclusão, arquivamento, exclusão, aportes e
 * resgates que movimentam uma conta (sem transferência), histórico de movimentações, com exclusão, e aporte
 * automático (criar, editar, pausar e remover).
 */
@Component({
  selector: 'gef-goals-page',
  host: { class: 'block' },
  imports: [
    ReactiveFormsModule,
    ActionMenu,
    AutoContributionCard,
    AutoContributionSheet,
    ColorSwatch,
    ConfirmDialog,
    DateField,
    EmptyView,
    ErrorView,
    Icon,
    IconPicker,
    LoadingView,
    MoneyInput,
    Select,
    Sheet,
  ],
  template: `
    <section class="space-y-6">
      <header class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <h1 class="text-title-lg font-bold">Metas e Reservas</h1>
        <button
          type="button"
          class="gef-btn-primary flex items-center justify-center gap-2 sm:w-auto"
          data-testid="new-goal-btn"
          (click)="startCreate()"
        >
          <gef-icon name="plus" [size]="18" />Nova meta
        </button>
      </header>

      @if (skipped().length > 0) {
        <ul class="space-y-2" aria-label="Avisos de aporte automático" data-testid="skipped-notices">
          @for (notice of skipped(); track notice.goalId) {
            <li class="gef-alert-warning space-y-2" [attr.data-testid]="'skipped-notice-' + notice.goalId">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="flex min-w-0 flex-1 basis-60 items-start gap-2">
                  <gef-icon class="mt-0.5 shrink-0" name="alert" [size]="18" />
                  <span class="min-w-0 break-words">{{ skippedText(notice) }}</span>
                </p>
                <button
                  type="button"
                  class="gef-btn-sm ml-auto shrink-0"
                  [attr.data-testid]="'skipped-dismiss-' + notice.goalId"
                  [attr.aria-label]="'Descartar aviso de aporte pulado da meta ' + notice.goalName"
                  [attr.aria-busy]="dismissingId() === notice.goalId"
                  [disabled]="dismissingId() !== null"
                  (click)="dismissSkipped(notice)"
                >
                  {{ dismissingId() === notice.goalId ? 'Descartando…' : 'Descartar' }}
                </button>
              </div>
              @if (dismissError()?.goalId === notice.goalId) {
                <p class="text-caption text-gefinc-danger" role="alert">{{ dismissError()!.text }}</p>
              }
            </li>
          }
        </ul>
      }

      <div class="gef-seg-track sm:max-w-md" role="group" aria-label="Filtrar metas por situação">
        @for (tab of statusTabs; track tab.value) {
          <button
            type="button"
            class="gef-seg-btn max-sm:px-1.5"
            [attr.aria-pressed]="statusFilter() === tab.value"
            [attr.data-testid]="'goals-tab-' + tab.value.toLowerCase()"
            (click)="selectStatus(tab.value)"
          >
            {{ tab.label }}
          </button>
        }
      </div>

      @if (message(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      }

      @if (loading()) {
        <gef-loading variant="list" message="Carregando metas…" />
      } @else if (loadError()) {
        <gef-error [message]="loadError()!" [variant]="loadOffline() ? 'offline' : 'error'" (retry)="load()" />
      } @else if (summary(); as s) {
        @if (s.activeCount > 0) {
          <div class="space-y-3" data-testid="goals-summary-card">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-title-md font-semibold">
                Consolidado das metas ativas ({{ s.activeCount }})
              </h2>
              <span class="gef-badge border-gefinc-primary/40 text-gefinc-primary" data-testid="goals-summary-percent">
                <gef-icon [name]="s.overallProgressPercent >= 100 ? 'check' : 'clock'" [size]="14" />
                {{ formatPct(s.overallProgressPercent) }}
              </span>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div class="gef-kpi gef-card p-3">
                <p class="text-caption text-gefinc-muted">Total acumulado</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-primary" data-testid="goals-summary-saved">
                  {{ money(s.totalSaved) }}
                </p>
              </div>
              <div class="gef-kpi gef-card p-3">
                <p class="text-caption text-gefinc-muted">Total das metas</p>
                <p class="financial-value text-title-md font-extrabold" data-testid="goals-summary-target">
                  {{ money(s.totalTarget) }}
                </p>
              </div>
              <div class="gef-kpi gef-card p-3">
                <p class="text-caption text-gefinc-muted">Falta alcançar</p>
                <p class="financial-value text-title-md font-extrabold" data-testid="goals-summary-remaining">
                  {{ money(s.totalRemaining) }}
                </p>
              </div>
            </div>

            <p class="flex items-start gap-1.5 text-caption text-gefinc-muted" data-testid="goals-outside-balance">
              <gef-icon class="mt-0.5 shrink-0" name="eye-off" [size]="14" />
              <span>
                <strong class="financial-value font-semibold text-gefinc-text">{{ money(s.totalSaved) }}</strong>
                estão guardados nas metas ativas e não entram no Saldo Geral. Para usar esse dinheiro, resgate para uma conta.
              </span>
            </p>

            <div
              class="h-2.5 w-full overflow-hidden rounded-full bg-gefinc-border/60"
              role="progressbar"
              [attr.aria-valuenow]="progressWidth(s.overallProgressPercent)"
              aria-valuemin="0"
              aria-valuemax="100"
              [attr.aria-valuetext]="formatPct(s.overallProgressPercent) + ' das metas ativas'"
              aria-label="Progresso geral das metas ativas"
            >
              <div
                class="h-full rounded-full bg-gefinc-primary transition-all"
                [style.width.%]="progressWidth(s.overallProgressPercent)"
              ></div>
            </div>
          </div>
        }

        @if (s.items.length === 0) {
          <gef-empty
            icon="piggy"
            [title]="emptyTitle()"
            [hint]="emptyHint()"
          >
            @if (statusFilter() === 'ACTIVE') {
              <button type="button" class="gef-btn-secondary" (click)="startCreate()">Criar primeira meta</button>
            }
          </gef-empty>
        } @else {
          <ul class="grid gap-3 lg:grid-cols-2" data-testid="goals-list">
            @for (goal of s.items; track goal.id) {
              <li class="gef-card flex min-w-0 flex-col gap-3 p-4" [attr.data-goal-id]="goal.id">
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 items-start gap-3">
                    <span
                      class="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gefinc-border/60"
                      [style.background]="goal.colorHex ? goal.colorHex + '1A' : null"
                      [style.color]="goal.colorHex ?? null"
                      [class.bg-gefinc-primary/10]="!goal.colorHex"
                      [class.text-gefinc-primary]="!goal.colorHex"
                    >
                      <gef-icon [name]="goal.icon" [size]="20" />
                    </span>
                    <div class="min-w-0 space-y-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <h3 class="max-w-full truncate text-body-base font-semibold">{{ goal.name }}</h3>
                        @if (goal.paceStatus; as pace) {
                          <span
                            class="gef-badge whitespace-nowrap"
                            [attr.data-pace]="pace"
                            [class.border-gefinc-primary/40]="pace === 'AHEAD' || pace === 'ON_TRACK' || pace === 'COMPLETED'"
                            [class.text-gefinc-primary]="pace === 'AHEAD' || pace === 'ON_TRACK' || pace === 'COMPLETED'"
                            [class.border-gefinc-warning/40]="pace === 'BEHIND'"
                            [class.text-gefinc-warning]="pace === 'BEHIND'"
                            [class.border-gefinc-danger/40]="pace === 'OVERDUE'"
                            [class.bg-gefinc-danger/10]="pace === 'OVERDUE'"
                            [class.text-gefinc-danger]="pace === 'OVERDUE'"
                          >
                            <gef-icon [name]="paceIcon(pace)" [size]="14" />{{ paceLabel(pace) }}
                          </span>
                        }
                      </div>
                    </div>
                  </div>

                  <gef-action-menu
                    class="shrink-0"
                    [label]="'Ações da meta ' + goal.name"
                    [items]="menuItems(goal)"
                    (selected)="onMenuAction(goal, $event)"
                  />
                </div>

                <div class="space-y-1.5">
                  <div class="flex flex-wrap items-baseline justify-between gap-2 text-caption">
                    <span class="text-gefinc-muted">
                      <strong class="financial-value text-body-base font-bold text-gefinc-text">
                        {{ money(goal.currentAmount) }}
                      </strong>
                      de
                      <span class="financial-value">{{ money(goal.targetAmount) }}</span>
                    </span>
                    <span class="font-semibold text-gefinc-primary">{{ formatPct(goal.progressPercent) }}</span>
                  </div>

                  <div
                    class="h-2 w-full overflow-hidden rounded-full bg-gefinc-border/60"
                    role="progressbar"
                    [attr.aria-valuenow]="progressWidth(goal.progressPercent)"
                    aria-valuemin="0"
                    aria-valuemax="100"
                    [attr.aria-valuetext]="valueText(goal)"
                    [attr.aria-label]="'Progresso da meta ' + goal.name"
                  >
                    <div
                      class="h-full rounded-full transition-all"
                      [style.width.%]="progressWidth(goal.progressPercent)"
                      [style.background]="goal.colorHex ?? null"
                      [class.bg-gefinc-primary]="!goal.colorHex"
                    ></div>
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-2 text-caption text-gefinc-muted">
                    <span>
                      @if (goal.remainingAmount === '0.00') {
                        Meta atingida
                      } @else {
                        Faltam <strong class="financial-value text-gefinc-text">{{ money(goal.remainingAmount) }}</strong>
                      }
                    </span>
                    @if (goal.targetDate) {
                      <span>
                        Prazo: <strong class="font-medium text-gefinc-text">{{ formatDate(goal.targetDate) }}</strong>
                        @if (goal.suggestedMonthlyContribution && goal.suggestedMonthlyContribution !== '0.00') {
                          · Sugestão: <strong class="financial-value text-gefinc-text">{{ money(goal.suggestedMonthlyContribution) }}/mês</strong>
                        }
                      </span>
                    }
                  </div>
                </div>

                @if (goal.autoContribution) {
                  <gef-auto-contribution-card
                    [goal]="goal"
                    [busy]="togglingAutoId() !== null"
                    (toggled)="toggleAuto(goal)"
                    (edit)="openAuto(goal)"
                    (remove)="askRemoveAuto(goal)"
                  />
                }

                <div class="mt-auto flex flex-wrap items-center gap-2 pt-1">
                  @if (goal.status === 'ACTIVE') {
                    <button
                      type="button"
                      class="gef-btn-sm gef-btn-sm-primary shrink-0"
                      [attr.data-testid]="'contribute-goal-' + goal.id"
                      [attr.aria-label]="'Aportar / Resgatar na meta ' + goal.name"
                      (click)="openContribute(goal)"
                    >
                      Aportar / Resgatar
                    </button>
                  }
                  <button
                    type="button"
                    class="gef-btn-sm shrink-0"
                    [attr.data-testid]="'history-goal-' + goal.id"
                    [attr.aria-label]="'Histórico da meta ' + goal.name"
                    (click)="openHistory(goal)"
                  >
                    Histórico
                  </button>
                  @if (goal.status === 'ACTIVE' && !goal.autoContribution) {
                    <button
                      type="button"
                      class="gef-btn-sm shrink-0"
                      [attr.data-testid]="'auto-setup-' + goal.id"
                      [attr.aria-label]="'Ligar automático na meta ' + goal.name"
                      (click)="openAuto(goal)"
                    >
                      Ligar automático
                    </button>
                  }
                </div>
              </li>
            }
          </ul>
        }
      }
    </section>

    <!-- Sheet de criação/edição -->
    <gef-sheet
      [open]="formOpen()"
      [heading]="editing() ? 'Editar meta' : 'Nova meta'"
      [dismissible]="!savingGoal()"
      (closed)="closeForm()"
    >
      @if (formOpen()) {
        <form class="space-y-4" [formGroup]="goalForm" (ngSubmit)="saveGoal()" novalidate>
          @if (formError(); as err) {
            <p class="gef-alert-error" role="alert">{{ err }}</p>
          }

          <div>
            <label class="gef-label" for="goal-name">Nome da meta</label>
            <input
              id="goal-name"
              type="text"
              class="gef-input"
              formControlName="name"
              maxlength="80"
              placeholder="Ex.: Reserva de emergência, Viagem…"
              [attr.aria-invalid]="goalError('name') ? 'true' : null"
              [attr.aria-describedby]="goalError('name') ? 'goal-name-error' : null"
            />
            @if (goalError('name'); as text) {
              <p class="gef-field-error" id="goal-name-error" data-testid="error-name">{{ text }}</p>
            }
          </div>

          <div>
            <gef-money-input label="Valor-alvo" formControlName="targetAmount" />
            @if (goalError('targetAmount'); as text) {
              <p class="gef-field-error" role="alert" data-testid="error-targetAmount">{{ text }}</p>
            }
          </div>

          @if (!editing()) {
            <div>
              <gef-money-input label="Valor inicial (opcional)" formControlName="initialAmount" />
              @if (goalError('initialAmount'); as text) {
                <p class="gef-field-error" role="alert" data-testid="error-initialAmount">{{ text }}</p>
              }
              <p class="mt-1 text-caption text-gefinc-muted" data-testid="initial-amount-hint">
                Se você já tem parte do valor guardado, informe aqui. Esse saldo inicial não sai de nenhuma conta e só pode
                ser informado agora; depois, o dinheiro entra na meta por aportes de uma conta.
              </p>
            </div>
          }

          <div>
            <gef-date-field
              inputId="goal-target-date"
              label="Prazo (opcional)"
              formControlName="targetDate"
              [describedBy]="goalError('targetDate') ? 'goal-target-date-error' : null"
            />
            @if (goalError('targetDate'); as text) {
              <p class="gef-field-error" id="goal-target-date-error" data-testid="error-targetDate">{{ text }}</p>
            }
          </div>

          <div>
            <span class="gef-label" aria-hidden="true">Ícone</span>
            <gef-icon-picker label="Ícone da meta" formControlName="icon" />
            @if (goalError('icon'); as text) {
              <p class="gef-field-error" role="alert" data-testid="error-icon">{{ text }}</p>
            }
          </div>

          <div>
            <span class="gef-label" aria-hidden="true">Cor</span>
            <gef-color-swatch
              label="Cor da meta"
              defaultLabel="Usar cor padrão"
              formControlName="colorHex"
            />
            @if (goalError('colorHex'); as text) {
              <p class="gef-field-error" role="alert" data-testid="error-colorHex">{{ text }}</p>
            }
          </div>

          <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" class="gef-btn-secondary w-full sm:w-auto" [disabled]="savingGoal()" (click)="closeForm()">Cancelar</button>
            <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="savingGoal()">
              {{ savingGoal() ? 'Salvando…' : editing() ? 'Salvar alterações' : 'Criar meta' }}
            </button>
          </div>
        </form>
      }
    </gef-sheet>

    <!-- Sheet de aporte / resgate rápido -->
    <gef-sheet
      [open]="contributeGoal() !== null"
      [heading]="contributeGoal() ? 'Movimentar: ' + contributeGoal()!.name : 'Movimentar meta'"
      [dismissible]="!savingContribution()"
      (closed)="closeContribute()"
    >
      @if (contributeGoal(); as g) {
        <form class="space-y-4" [formGroup]="contributionForm" (ngSubmit)="saveContribution()" novalidate>
          @if (contributionError(); as err) {
            <p class="gef-alert-error" role="alert">{{ err }}</p>
          }

          <fieldset class="relative">
            <legend class="sr-only">Tipo de movimentação</legend>
            <div class="flex gap-2">
              <label class="gef-segment" data-testid="mode-deposit">
                <input
                  type="radio"
                  name="goal-contribution-mode"
                  value="deposit"
                  [checked]="contributionMode() === 'deposit'"
                  (change)="selectContributionMode('deposit')"
                />
                <gef-icon name="arrow-up" [size]="16" /><span>Aportar</span>
              </label>
              <label class="gef-segment" data-tone="danger" data-testid="mode-withdraw">
                <input
                  type="radio"
                  name="goal-contribution-mode"
                  value="withdraw"
                  [checked]="contributionMode() === 'withdraw'"
                  (change)="selectContributionMode('withdraw')"
                />
                <gef-icon name="arrow-down" [size]="16" /><span>Resgatar</span>
              </label>
            </div>
          </fieldset>

          <p class="text-caption text-gefinc-muted">
            Acumulado atual: <strong class="financial-value text-gefinc-text">{{ money(g.currentAmount) }}</strong>
            de <span class="financial-value">{{ money(g.targetAmount) }}</span>
          </p>

          <div>
            <gef-money-input label="Valor" formControlName="amount" />
            @if (contributionFieldError('amount'); as text) {
              <p class="gef-field-error" role="alert" data-testid="error-amount">{{ text }}</p>
            }
          </div>

          @if (contributionMode() === 'withdraw' && isPositive(g.externalAmount)) {
            <div class="gef-alert-warning space-y-2" role="note" data-testid="external-notice">
              <p class="flex items-start gap-2">
                <gef-icon class="mt-0.5 shrink-0" name="alert" [size]="18" />
                <span>
                  <strong class="financial-value">{{ money(g.externalAmount!) }}</strong> desta meta nunca saiu de uma conta
                  (é o saldo inicial ou uma anotação anterior). Ao resgatar, esse dinheiro <strong>entra na conta escolhida</strong>{{ externalBalanceNote() }}
                  Se ele não existe de verdade, exclua o registro no histórico em vez de resgatar.
                </span>
              </p>
              <button
                type="button"
                class="gef-btn-sm w-full whitespace-normal text-center"
                data-testid="external-open-history"
                [disabled]="savingContribution()"
                (click)="openHistoryFromContribute(g)"
              >
                Ver histórico para excluir o registro
              </button>
            </div>
          }

          <div>
            @if (contributionAccountOptions().length === 0) {
              <p class="gef-alert-warning flex items-start gap-2" role="note" data-testid="no-accounts">
                <gef-icon class="mt-0.5 shrink-0" name="alert" [size]="18" />
                <span>Cadastre uma conta bancária ou em dinheiro ativa para aportar ou resgatar.</span>
              </p>
            } @else {
              <gef-select
                [label]="contributionMode() === 'deposit' ? 'Aportar da conta' : 'Resgatar para a conta'"
                formControlName="accountId"
                [options]="contributionAccountOptions()"
                [invalid]="!!contributionFieldError('accountId')"
                [describedBy]="contributionFieldError('accountId') ? 'contrib-account-error' : 'contrib-account-hint'"
              />
              @if (contributionFieldError('accountId'); as text) {
                <p class="gef-field-error" id="contrib-account-error" data-testid="error-accountId">{{ text }}</p>
              }
              <p class="mt-1 text-caption text-gefinc-muted" id="contrib-account-hint" data-testid="contribution-account-hint">
                @if (lockedDestination()) {
                  Destino fixo: esta meta tem aporte automático (ligado ou pausado) nesta conta, então todo resgate vai
                  para ela, inclusive o que veio de outras contas. Para escolher outra, remova o aporte automático.
                } @else if (contributionMode() === 'deposit') {
                  O valor sai da conta escolhida e fica guardado na meta. Não cria despesa nem transferência.
                } @else {
                  O valor sai da meta e entra na conta escolhida. Não cria receita nem transferência.
                }
              </p>
            }
            <p class="mt-1 text-caption text-gefinc-muted" data-testid="contribution-date-note">
              Data: hoje ({{ formatDate(contributionDay()) }}).
            </p>
          </div>

          <div>
            <label class="gef-label" for="contrib-note">Observação (opcional)</label>
            <input
              id="contrib-note"
              type="text"
              class="gef-input"
              formControlName="note"
              maxlength="120"
              placeholder="Ex.: Aporte mensal, 13º salário…"
              [attr.aria-invalid]="contributionFieldError('note') ? 'true' : null"
              [attr.aria-describedby]="contributionFieldError('note') ? 'contrib-note-error' : null"
            />
            @if (contributionFieldError('note'); as text) {
              <p class="gef-field-error" id="contrib-note-error" data-testid="error-note">{{ text }}</p>
            }
          </div>

          <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" class="gef-btn-secondary w-full sm:w-auto" [disabled]="savingContribution()" (click)="closeContribute()">Cancelar</button>
            <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="savingContribution() || contributionAccountOptions().length === 0">
              {{ savingContribution() ? 'Registrando…' : contributionMode() === 'deposit' ? 'Registrar aporte' : 'Registrar resgate' }}
            </button>
          </div>
        </form>
      }
    </gef-sheet>

    <!-- Sheet de histórico -->
    <gef-sheet
      [open]="historyGoal() !== null"
      [heading]="historyGoal() ? 'Histórico: ' + historyGoal()!.name : 'Histórico'"
      (closed)="closeHistory()"
    >
      @if (historyLoading()) {
        <gef-loading variant="list" message="Carregando movimentações…" />
      } @else if (historyError(); as err) {
        <gef-error [message]="err" (retry)="reloadHistory()" />
      } @else if (historyItems().length === 0) {
        <gef-empty
          icon="piggy"
          title="Nenhuma movimentação registrada"
          hint="Registre aportes ou resgates para acompanhar a evolução desta meta."
        />
      } @else {
        <ul class="divide-y divide-gefinc-border" data-testid="goal-history-list">
          @for (entry of historyItems(); track entry.id) {
            <li class="flex items-start justify-between gap-3 py-3" [attr.data-entry-id]="entry.id">
              <div class="min-w-0 space-y-0.5">
                <p class="flex flex-wrap items-center gap-1.5 text-caption font-medium text-gefinc-text">
                  {{ formatDate(entry.contributionDate) }}
                  @if (originLabel(entry); as label) {
                    <span class="gef-badge border-gefinc-border text-gefinc-muted">{{ label }}</span>
                  }
                </p>
                <p class="break-words text-caption text-gefinc-muted">{{ entryKind(entry) }}</p>
                @if (entry.note) {
                  <p class="truncate text-caption text-gefinc-muted">{{ entry.note }}</p>
                }
              </div>
              <div class="flex shrink-0 flex-col items-end gap-2">
                <span
                  class="financial-value text-body-base font-bold"
                  [class.text-gefinc-primary]="!entry.amount.startsWith('-')"
                  [class.text-gefinc-danger]="entry.amount.startsWith('-')"
                >
                  {{ entry.amount.startsWith('-') ? '-' + money(entry.amount.slice(1)) : '+' + money(entry.amount) }}
                </span>
                <button
                  type="button"
                  class="gef-btn-sm gef-btn-sm-danger"
                  [attr.data-testid]="'delete-contribution-' + entry.id"
                  [attr.aria-label]="entryDeleteLabel(entry)"
                  (click)="askDeleteEntry(entry)"
                >
                  <gef-icon class="mr-1" name="trash" [size]="16" />Excluir
                </button>
              </div>
            </li>
          }
        </ul>
      }
    </gef-sheet>

    <gef-confirm-dialog
      [open]="deletingGoal() !== null"
      heading="Excluir meta?"
      confirmLabel="Excluir"
      tone="danger"
      [busy]="deletingBusy()"
      [error]="deleteError()"
      [blocked]="goalDeleteBlocked()"
      (confirmed)="confirmDelete()"
      (cancelled)="closeDelete()"
    >
      @if (deletingGoal(); as g) {
        <p>
          A meta "{{ g.name }}" será excluída e some das listas e do painel. Os saldos das contas, atuais e passados, não mudam.
        </p>
      }
    </gef-confirm-dialog>

    <gef-confirm-dialog
      [open]="deletingEntry() !== null"
      [heading]="entryDeleteHeading()"
      [confirmLabel]="entryDeleteConfirmLabel()"
      tone="danger"
      [busy]="deletingEntryBusy()"
      [error]="deleteEntryError()"
      (confirmed)="confirmDeleteEntry()"
      (cancelled)="closeDeleteEntry()"
    >
      @if (deletingEntry(); as entry) {
        <p data-testid="delete-entry-effect">{{ entryDeleteEffect(entry) }}</p>
        <p class="text-gefinc-muted">Aportes e resgates não podem ser editados: para corrigir, exclua e registre de novo.</p>
      }
    </gef-confirm-dialog>

    <gef-auto-contribution-sheet
      (saved)="onAutoSaved($event)"
      (stale)="reloadStale()"
      (gone)="reloadAfterNotFound($event)"
      (accountUnavailable)="reloadGoalsAndAccounts()"
    />

    <gef-confirm-dialog
      [open]="removingAuto() !== null"
      heading="Remover aporte automático?"
      confirmLabel="Remover automático"
      busyLabel="Removendo…"
      tone="danger"
      [busy]="removingAutoBusy()"
      [error]="removeAutoError()"
      (confirmed)="confirmRemoveAuto()"
      (cancelled)="closeRemoveAuto()"
    >
      @if (removingAuto(); as g) {
        <p>
          Nenhum novo aporte automático será feito na meta "{{ g.name }}" e o destino do resgate volta a ser livre. Os
          aportes já feitos continuam na meta.
        </p>
        @if (g.status === 'ACTIVE') {
          <p class="text-gefinc-muted">Para só suspender os aportes, use Pausar.</p>
        }
      }
    </gef-confirm-dialog>
  `,
})
export class GoalsPage {
  private readonly api = inject(GoalsApi);
  private readonly refs = inject(ReferenceData);
  private readonly notices = inject(NoticeService);
  private readonly freshness = inject(DATA_FRESHNESS);
  private readonly fb = inject(FormBuilder);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly statusTabs: readonly { value: GoalStatus; label: string }[] = [
    { value: 'ACTIVE', label: 'Ativas' },
    { value: 'COMPLETED', label: 'Concluídas' },
    { value: 'ARCHIVED', label: 'Arquivadas' },
  ];

  protected readonly statusFilter = signal<GoalStatus>('ACTIVE');
  protected readonly summary = signal<GoalsSummary | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly loadOffline = signal(false);
  protected readonly staleAt = signal<Date | null>(null);
  protected readonly message = signal<string | null>(null);

  /** Fora de `summary`: o aviso não some enquanto a troca de aba carrega. */
  protected readonly skipped = signal<readonly GoalSkippedContribution[]>([]);
  protected readonly dismissingId = signal<number | null>(null);
  protected readonly dismissError = signal<{ goalId: number; text: string } | null>(null);

  protected readonly eligibleAccounts = computed(() =>
    this.refs.accounts().filter((a) => a.active && holdsBalance(a)),
  );
  /** Contas que podem dar ou receber o dinheiro da meta: bancárias ou em dinheiro, ativas. */
  protected readonly accountOptions = computed<SelectOption[]>(() =>
    this.eligibleAccounts().map((a) => ({
      value: String(a.id),
      label: a.includeInBalance ? a.name : `${a.name} (Fora do Saldo Geral)`,
    })),
  );

  // Sheet criação / edição
  protected readonly formOpen = signal(false);
  protected readonly editing = signal<Goal | null>(null);
  protected readonly savingGoal = signal(false);
  protected readonly formError = signal<string | null>(null);
  private readonly goalServerErrors = signal<Record<string, string>>({});
  protected readonly goalForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(80)]],
    targetAmount: ['', [positiveAmount]],
    initialAmount: [''],
    targetDate: [''],
    icon: [null as AccountIcon | null],
    colorHex: [null as string | null],
  });

  // Sheet aporte / resgate
  protected readonly contributeGoal = signal<Goal | null>(null);
  protected readonly contributionMode = signal<'deposit' | 'withdraw'>('deposit');
  protected readonly savingContribution = signal(false);
  protected readonly contributionError = signal<string | null>(null);
  private readonly contributionServerErrors = signal<Record<string, string>>({});
  /** Chave de idempotência da tentativa: reutilizada no reenvio do mesmo corpo, nova quando algo muda. */
  private attempt: { key: string; fingerprint: string } | null = null;
  /** Recusa por dados mudados em outro aparelho: o formulário aberto se atualiza quando a lista chegar. */
  private pendingResync: { goalId: number; reason: string } | null = null;
  protected readonly contributionForm = this.fb.nonNullable.group({
    amount: ['', [positiveAmount]],
    accountId: ['', [Validators.required]],
    note: ['', [Validators.maxLength(120)]],
  });
  /** O aporte e o resgate são sempre de hoje: a tela mostra o dia, mas não envia data. */
  protected readonly contributionDay = signal(todayIso());

  /** Conta escolhida no formulário de aporte e resgate (acompanha o campo, que não é um signal). */
  private readonly chosenAccountId = toSignal(this.contributionForm.controls.accountId.valueChanges, {
    initialValue: '',
  });
  /** O aviso do resgate só afirma o efeito no Saldo Geral quando sabe qual conta foi escolhida. */
  protected readonly externalBalanceNote = computed(() => {
    const account = this.eligibleAccounts().find((a) => String(a.id) === this.chosenAccountId());
    if (!account) {
      return '.';
    }
    return account.includeInBalance
      ? ' e passa a somar no Saldo Geral.'
      : '. Essa conta está fora do Saldo Geral, então ele não soma lá.';
  });

  // Sheet histórico
  protected readonly historyGoal = signal<Goal | null>(null);
  protected readonly historyItems = signal<GoalContribution[]>([]);
  protected readonly historyLoading = signal(false);
  protected readonly historyError = signal<string | null>(null);

  // Confirmação de exclusão da meta
  protected readonly deletingGoal = signal<Goal | null>(null);
  protected readonly deletingBusy = signal(false);
  protected readonly deleteError = signal<string | null>(null);
  /** Meta com dinheiro não é excluída: a confirmação vira uma explicação, sem ação destrutiva. */
  protected readonly goalDeleteBlocked = computed(() => {
    const goal = this.deletingGoal();
    return goal && isPositive(goal.currentAmount) ? this.goalBalanceMessage(goal.currentAmount, goal.status) : null;
  });

  // Confirmação de exclusão de aporte ou resgate (no histórico)
  protected readonly deletingEntry = signal<GoalContribution | null>(null);
  protected readonly deletingEntryBusy = signal(false);
  protected readonly deleteEntryError = signal<string | null>(null);
  /** Chave de idempotência da exclusão: reutilizada no reenvio, nova quando a recusa foi definitiva. */
  private entryAttempt: { key: string; fingerprint: string } | null = null;

  // Aporte automático
  private readonly autoSheet = viewChild.required(AutoContributionSheet);
  protected readonly togglingAutoId = signal<number | null>(null);
  protected readonly removingAuto = signal<Goal | null>(null);
  protected readonly removingAutoBusy = signal(false);
  protected readonly removeAutoError = signal<string | null>(null);

  /** Conta obrigatória do resgate: a do automático (ligado ou pausado), enquanto ela puder ser usada. */
  protected readonly lockedDestination = computed(() => {
    const auto = this.contributeGoal()?.autoContribution;
    if (this.contributionMode() !== 'withdraw' || !auto?.accountId) {
      return null;
    }
    return auto.status === 'ACTIVE' || auto.status === 'PAUSED' ? auto : null;
  });

  /** A conta obrigatória aparece mesmo que a lista local ainda não a tenha. */
  protected readonly contributionAccountOptions = computed<SelectOption[]>(() => {
    const options = this.accountOptions();
    const locked = this.lockedDestination();
    if (!locked || options.some((o) => o.value === String(locked.accountId))) {
      return options;
    }
    return [...options, { value: String(locked.accountId), label: locked.accountName ?? 'Conta do aporte automático' }];
  });

  /** Só a resposta da carga mais recente vale (troca rápida de aba ou de meta). */
  private loadSeq = 0;
  private historySeq = 0;

  protected readonly money = formatBRL;
  protected readonly isPositive = isPositive;
  protected readonly formatDate = isoToBR;
  protected readonly sync = formatSyncedAt;
  protected readonly paceLabel = goalPaceLabel;
  protected readonly progressWidth = goalProgressWidth;
  protected readonly formatPct = formatGoalPercent;

  constructor() {
    // O motivo dado pelo servidor vale para o valor enviado: ao editar o campo, ele sai da tela.
    for (const [field, control] of Object.entries<AbstractControl>(this.goalForm.controls)) {
      control.valueChanges
        .pipe(takeUntilDestroyed())
        .subscribe(() => this.clearServerError(this.goalServerErrors, this.formError, field));
    }
    for (const [field, control] of Object.entries(this.contributionForm.controls)) {
      control.valueChanges
        .pipe(takeUntilDestroyed())
        .subscribe(() => this.clearServerError(this.contributionServerErrors, this.contributionError, field));
    }
    if (!this.refs.accountsLoaded()) {
      this.refs.refresh();
    }
    effect(() => {
      const status = this.statusFilter();
      untracked(() => {
        // Troca de aba: as metas da aba anterior saem da tela (volta o esqueleto).
        this.summary.set(null);
        this.load(status);
      });
    });
    effect(() => {
      if (this.notices.dataChangedCount() > 0) {
        untracked(() => this.load());
      }
    });
  }

  protected selectStatus(status: GoalStatus): void {
    this.statusFilter.set(status);
  }

  protected load(status: GoalStatus = this.statusFilter()): void {
    const seq = ++this.loadSeq;
    // Recarga depois de uma ação mantém a lista na tela (e o foco no botão que abriu o painel).
    this.loading.set(this.summary() === null);
    this.loadError.set(null);
    this.loadOffline.set(false);
    this.api.list(status).subscribe({
      next: (res) => {
        if (seq !== this.loadSeq) {
          return;
        }
        this.summary.set(res);
        this.skipped.set(res.skippedContributions ?? []);
        this.staleAt.set(this.freshness());
        this.loading.set(false);
        this.resyncContribution(res.items);
      },
      error: (err) => {
        if (seq !== this.loadSeq) {
          return;
        }
        const problem = toProblem(err);
        this.loadError.set(messageFor(problem));
        this.loadOffline.set(isOfflineProblem(problem));
        this.loading.set(false);
      },
    });
  }

  protected skippedText({ goalName, count, lastDate }: GoalSkippedContribution): string {
    const [year, month, day] = lastDate.split('-');
    // O aviso fica até ser descartado: de um ano anterior, só dia e mês confundiriam.
    const date = serverTodayIso().startsWith(year) ? `${day}/${month}` : isoToBR(lastDate);
    return count > 1
      ? `Aporte automático de ${goalName}: ${count} aportes pulados por falta de saldo, o mais recente em ${date}.`
      : `Aporte automático de ${goalName} não aconteceu por falta de saldo em ${date}.`;
  }

  protected dismissSkipped(notice: GoalSkippedContribution): void {
    const { goalId, lastDate } = notice;
    if (this.dismissingId() !== null) {
      return;
    }
    this.message.set(null);
    this.dismissError.set(null);
    this.dismissingId.set(goalId);
    this.api.dismissSkippedContributions(goalId, lastDate).subscribe({
      next: () => {
        this.dismissingId.set(null);
        const index = this.skipped().findIndex((n) => n.goalId === goalId);
        this.skipped.update((list) => list.filter((n) => n.goalId !== goalId));
        // O botão some com o aviso: o foco vai para o aviso vizinho ou, sem nenhum, para a aba atual.
        const neighbour = this.skipped()[index] ?? this.skipped()[index - 1];
        this.focusWhenRendered(
          neighbour ? `[data-testid="skipped-dismiss-${neighbour.goalId}"]` : CURRENT_TAB,
        );
        this.notices.toast('Aviso descartado.');
        this.load();
      },
      error: (err) => {
        this.dismissingId.set(null);
        const problem = toProblem(err);
        if (problem.status === 404) {
          this.reloadAfterNotFound(problem);
          this.focusWhenRendered(CURRENT_TAB);
          return;
        }
        this.dismissError.set({ goalId, text: messageFor(problem) });
        this.focusWhenRendered(`[data-testid="skipped-dismiss-${goalId}"]`);
      },
    });
  }

  private focusWhenRendered(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }

  protected emptyTitle(): string {
    const at = this.staleAt();
    if (at) {
      return `Nenhuma meta na última sincronização (${this.sync(at)})`;
    }
    switch (this.statusFilter()) {
      case 'ACTIVE':
        return 'Nenhuma meta ativa';
      case 'COMPLETED':
        return 'Nenhuma meta concluída';
      case 'ARCHIVED':
        return 'Nenhuma meta arquivada';
    }
  }

  protected emptyHint(): string {
    if (this.staleAt()) {
      return 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.';
    }
    switch (this.statusFilter()) {
      case 'ACTIVE':
        return 'Crie metas financeiras ou caixinhas de reserva para acompanhar seus objetivos sem misturar com receitas e despesas.';
      case 'COMPLETED':
        return 'Quando você concluir uma meta, ela aparecerá aqui para consulta.';
      case 'ARCHIVED':
        return 'Metas pausadas ou arquivadas ficam guardadas aqui e podem ser reativadas quando quiser.';
    }
  }

  protected menuItems(goal: Goal): ActionMenuItem[] {
    const items: ActionMenuItem[] = [{ id: 'edit', label: 'Editar', icon: 'edit' }];
    if (goal.status === 'ACTIVE') {
      items.push({ id: 'complete', label: 'Marcar como concluída', icon: 'check' });
      items.push({ id: 'archive', label: 'Arquivar', icon: 'inbox' });
    } else {
      items.push({ id: 'reactivate', label: 'Reativar', icon: 'undo' });
    }
    items.push({ id: 'delete', label: 'Excluir', icon: 'trash', tone: 'danger' });
    return items;
  }

  protected onMenuAction(goal: Goal, actionId: string): void {
    switch (actionId) {
      case 'edit':
        this.startEdit(goal);
        break;
      case 'complete':
        this.changeStatus(goal, 'COMPLETED', 'Meta marcada como concluída.');
        break;
      case 'archive':
        this.changeStatus(goal, 'ARCHIVED', 'Meta arquivada.');
        break;
      case 'reactivate':
        this.changeStatus(goal, 'ACTIVE', 'Meta reativada.');
        break;
      case 'delete':
        this.deleteError.set(null);
        this.deletingGoal.set(goal);
        break;
    }
  }

  protected startCreate(): void {
    this.editing.set(null);
    this.message.set(null);
    this.formError.set(null);
    this.goalServerErrors.set({});
    this.goalForm.reset({
      name: '',
      targetAmount: '',
      initialAmount: '',
      targetDate: '',
      icon: 'piggy',
      colorHex: null,
    });
    this.formOpen.set(true);
  }

  protected startEdit(goal: Goal): void {
    this.editing.set(goal);
    this.message.set(null);
    this.formError.set(null);
    this.goalServerErrors.set({});
    this.goalForm.reset({
      name: goal.name,
      targetAmount: goal.targetAmount,
      initialAmount: '',
      targetDate: goal.targetDate ?? '',
      icon: goal.icon,
      colorHex: goal.colorHex ?? null,
    });
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    if (this.savingGoal()) {
      return;
    }
    this.formOpen.set(false);
    this.editing.set(null);
    this.formError.set(null);
  }

  protected goalError(field: GoalField): string | null {
    const server = this.goalServerErrors()[field];
    if (server) {
      return server;
    }
    const control = this.goalForm.controls[field];
    if (!control.touched || control.valid) {
      return null;
    }
    if (field === 'name') {
      return 'Informe o nome da meta.';
    }
    // O campo de data mostra a própria mensagem de formato.
    return field === 'targetAmount' ? 'Informe um valor maior que zero.' : null;
  }

  protected saveGoal(): void {
    if (this.savingGoal()) {
      return;
    }
    if (this.goalForm.invalid) {
      this.goalForm.markAllAsTouched();
      return;
    }
    this.savingGoal.set(true);
    this.formError.set(null);
    this.goalServerErrors.set({});
    const v = this.goalForm.getRawValue();
    const editing = this.editing();

    if (!editing) {
      const input: GoalInput = {
        name: v.name.trim(),
        targetAmount: v.targetAmount,
        ...(v.initialAmount && /[1-9]/.test(v.initialAmount) ? { initialAmount: v.initialAmount } : {}),
        ...(v.targetDate ? { targetDate: v.targetDate } : {}),
        ...(v.icon ? { icon: v.icon } : {}),
        ...(v.colorHex ? { colorHex: v.colorHex } : {}),
      };
      this.api.create(input).subscribe({
        next: () => {
          this.savingGoal.set(false);
          this.closeForm();
          this.notices.toast('Meta criada com sucesso.');
          this.load();
        },
        error: (err) => {
          this.savingGoal.set(false);
          this.showGoalProblem(toProblem(err));
        },
      });
      return;
    }

    const patch: GoalPatch = {
      version: editing.version,
      name: v.name.trim(),
      targetAmount: v.targetAmount,
      ...(v.targetDate
        ? { targetDate: v.targetDate }
        : editing.targetDate
          ? { clearTargetDate: true }
          : {}),
      // "Usar ícone padrão" limpa o campo; sem enviar o padrão, a edição manteria o ícone anterior.
      icon: v.icon ?? 'piggy',
      colorHex: v.colorHex ?? '',
    };
    this.api.patch(editing.id, patch).subscribe({
      next: () => {
        this.savingGoal.set(false);
        this.closeForm();
        this.notices.toast('Meta atualizada.');
        this.load();
      },
      error: (err) => {
        this.savingGoal.set(false);
        const problem = toProblem(err);
        if (problem.code === ERROR_CODES.staleVersion) {
          this.closeForm();
          this.reloadStale();
          return;
        }
        if (problem.status === 404) {
          this.closeForm();
          this.reloadAfterNotFound(problem);
          return;
        }
        this.showGoalProblem(problem);
      },
    });
  }

  private showGoalProblem(problem: ApiProblem): void {
    const visible: GoalField[] = ['name', 'targetAmount', 'targetDate', 'icon', 'colorHex'];
    const feedback = fieldFeedback(problem, this.editing() ? visible : [...visible, 'initialAmount']);
    this.goalServerErrors.set(feedback.fields);
    this.formError.set(feedback.message);
  }

  /** Versão desatualizada: repetir o envio falharia sempre; a lista volta atualizada. */
  protected reloadStale(): void {
    this.message.set('Esta meta foi alterada em outro dispositivo. Recarregamos a lista com a versão atual; tente de novo.');
    this.load();
  }

  /** Meta ou conta excluída em outro aparelho: contas e metas voltam atualizadas. */
  protected reloadAfterNotFound(problem: ApiProblem): void {
    this.message.set(`${messageFor(problem)} Recarregamos a lista.`);
    this.reloadGoalsAndAccounts();
  }

  protected reloadGoalsAndAccounts(): void {
    this.refs.refresh();
    this.load();
  }

  private changeStatus(goal: Goal, status: GoalStatus, toast: string): void {
    this.message.set(null);
    this.api.patch(goal.id, { version: goal.version, status }).subscribe({
      next: () => {
        this.notices.toast(toast);
        this.load();
      },
      error: (err) => {
        const problem = toProblem(err);
        if (problem.code === ERROR_CODES.staleVersion) {
          this.reloadStale();
          return;
        }
        if (problem.status === 404) {
          this.reloadAfterNotFound(problem);
          return;
        }
        this.message.set(messageFor(problem));
      },
    });
  }

  protected closeDelete(): void {
    if (this.deletingBusy()) {
      return;
    }
    this.deletingGoal.set(null);
    this.deleteError.set(null);
  }

  protected confirmDelete(): void {
    const target = this.deletingGoal();
    if (!target || this.deletingBusy()) {
      return;
    }
    this.deletingBusy.set(true);
    this.deleteError.set(null);
    this.api.delete(target.id).subscribe({
      next: () => {
        this.deletingBusy.set(false);
        this.deletingGoal.set(null);
        this.notices.toast('Meta excluída.');
        this.load();
      },
      error: (err) => {
        this.deletingBusy.set(false);
        const problem = toProblem(err);
        this.deleteError.set(
          problem.code === ERROR_CODES.goalHasBalance && !problem.detail
            ? this.goalBalanceMessage(String(problem.extras['currentAmount'] ?? target.currentAmount), target.status)
            : messageFor(problem),
        );
      },
    });
  }

  /** Por que a meta não pode ser excluída com dinheiro: resgatar antes (e reativar, se não estiver ativa). */
  private goalBalanceMessage(amount: string, status: GoalStatus): string {
    const reactivate =
      status === 'ACTIVE' ? '' : ` Como a meta está ${status === 'COMPLETED' ? 'concluída' : 'arquivada'}, reative a meta para poder resgatar.`;
    return `A meta tem ${formatBRL(amount)} guardado e não pode ser excluída. Resgate o valor para uma conta antes de excluir.${reactivate}`;
  }

  protected valueText(goal: Goal): string {
    const situation = goal.paceStatus
      ? goalPaceLabel(goal.paceStatus)
      : goal.remainingAmount === '0.00'
        ? 'Meta atingida'
        : 'Em andamento';
    return `${formatGoalPercent(goal.progressPercent)} · ${situation}`;
  }

  protected paceIcon(pace: NonNullable<Goal['paceStatus']>): string {
    if (pace === 'OVERDUE') {
      return 'alert';
    }
    return pace === 'BEHIND' ? 'clock' : 'check';
  }

  protected openContribute(goal: Goal): void {
    this.contributeGoal.set(goal);
    this.contributionMode.set('deposit');
    this.message.set(null);
    this.contributionError.set(null);
    this.contributionServerErrors.set({});
    this.contributionDay.set(todayIso());
    this.contributionForm.controls.accountId.enable();
    this.contributionForm.reset({ amount: '', accountId: '', note: '' });
  }

  protected closeContribute(): void {
    if (this.savingContribution()) {
      return;
    }
    this.pendingResync = null;
    this.contributeGoal.set(null);
    this.contributionError.set(null);
  }

  protected selectContributionMode(mode: 'deposit' | 'withdraw'): void {
    const account = this.contributionForm.controls.accountId;
    if (mode !== this.contributionMode()) {
      // A conta de quem dá o dinheiro não é a de quem recebe: a escolha anterior não vale para o outro sentido.
      account.enable();
      account.reset('');
    }
    this.contributionMode.set(mode);
    const locked = this.lockedDestination();
    if (locked) {
      account.setValue(String(locked.accountId));
      account.disable();
    }
    this.contributionError.set(null);
    this.contributionServerErrors.set({});
  }

  /** O alerta geral acompanha os erros de campo: sai junto com o último deles. */
  private clearServerError(
    fieldErrors: WritableSignal<Record<string, string>>,
    alert: WritableSignal<string | null>,
    field: string,
  ): void {
    const errors = fieldErrors();
    if (!(field in errors)) {
      return;
    }
    const rest = Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field));
    fieldErrors.set(rest);
    if (Object.keys(rest).length === 0) {
      alert.set(null);
    }
  }

  protected contributionFieldError(field: ContributionField): string | null {
    const server = this.contributionServerErrors()[field];
    if (server) {
      return server;
    }
    const control = this.contributionForm.controls[field];
    // Campo desabilitado (destino fixo) não é "válido" para o Angular, mas também não tem erro.
    if (control.disabled || !control.touched || control.valid) {
      return null;
    }
    if (field === 'amount') {
      return 'Informe um valor maior que zero.';
    }
    return field === 'accountId' ? 'Escolha a conta.' : null;
  }

  private keyFor(goalId: number, body: GoalContributionInput): string | undefined {
    const fingerprint = JSON.stringify([goalId, body]);
    if (!this.attempt || this.attempt.fingerprint !== fingerprint) {
      const key = newIdempotencyKey();
      this.attempt = key ? { key, fingerprint } : null;
    }
    return this.attempt?.key;
  }

  protected saveContribution(): void {
    const goal = this.contributeGoal();
    if (!goal || this.savingContribution()) {
      return;
    }
    if (this.contributionForm.invalid) {
      this.contributionForm.markAllAsTouched();
      return;
    }
    this.savingContribution.set(true);
    this.contributionError.set(null);
    this.contributionServerErrors.set({});
    const v = this.contributionForm.getRawValue();
    const mode = this.contributionMode();
    const input: GoalContributionInput = {
      amount: mode === 'withdraw' ? `-${v.amount}` : v.amount,
      accountId: Number(v.accountId),
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
    };

    this.api.addContribution(goal.id, input, this.keyFor(goal.id, input)).subscribe({
      next: (response) => {
        this.attempt = null;
        this.savingContribution.set(false);
        this.closeContribute();
        this.notices.toast(
          contributionMessage(mode, response.headers.get('Idempotent-Replayed') === 'true'),
        );
        this.load();
      },
      error: (err) => {
        this.savingContribution.set(false);
        const problem = toProblem(err);
        if (isDefinitiveRefusal(problem)) {
          this.attempt = null;
        }
        const balance = this.balanceMessage(problem);
        if (balance) {
          this.contributionServerErrors.set({ accountId: balance });
          this.contributionError.set(balance);
          return;
        }
        const feedback = fieldFeedback(problem, ['amount', 'accountId', 'note']);
        this.contributionServerErrors.set(feedback.fields);
        this.contributionError.set(feedback.message);
        // A conta, a meta ou o destino do automático mudou em outro aparelho: sem recarregar, o destino do
        // resgate segue travado.
        const refusedDestination = mode === 'withdraw' ? problem.fieldErrors['accountId'] : undefined;
        if (refusedDestination || problem.code === ERROR_CODES.accountInactive || problem.status === 404) {
          this.pendingResync = { goalId: goal.id, reason: refusedDestination ?? messageFor(problem) };
          this.reloadGoalsAndAccounts();
        }
      },
    });
  }

  /** Troca a meta do formulário pela recém-carregada e refaz a escolha da conta, que foi recusada. */
  private resyncContribution(items: Goal[]): void {
    const pending = this.pendingResync;
    if (!pending) {
      return;
    }
    this.pendingResync = null;
    if (this.contributeGoal()?.id !== pending.goalId) {
      return;
    }
    const fresh = items.find((g) => g.id === pending.goalId);
    if (!fresh) {
      this.contributeGoal.set(null);
      this.message.set(`${pending.reason} Recarregamos a lista.`);
      return;
    }
    this.contributeGoal.set(fresh);
    const account = this.contributionForm.controls.accountId;
    account.enable();
    account.reset('');
    this.selectContributionMode(this.contributionMode());
    this.contributionError.set(pending.reason);
  }

  /**
   * Recusa por saldo: o servidor manda o texto pronto ("há R$ X e são necessários R$ Y"); sem ele, a tela
   * monta a frase com os números do problema.
   */
  private balanceMessage(problem: ApiProblem): string | null {
    if (problem.code !== ERROR_CODES.insufficientBalance) {
      return null;
    }
    if (problem.detail) {
      return problem.detail;
    }
    const { available, required, subject, accountId } = problem.extras;
    if (typeof available !== 'string' || typeof required !== 'string') {
      return 'Saldo insuficiente para esta operação.';
    }
    const account = this.refs.accounts().find((a) => a.id === accountId);
    const where = subject === 'GOAL' ? 'na meta' : account ? `na conta ${account.name}` : 'na conta';
    return `Saldo insuficiente ${where}: há ${formatBRL(available)} e são necessários ${formatBRL(required)}.`;
  }

  // Aporte automático

  protected openAuto(goal: Goal): void {
    this.message.set(null);
    this.autoSheet().open(goal);
  }

  protected onAutoSaved(goal: Goal): void {
    // O botão "Ligar automático" deixa de existir depois de salvar: o foco vai para o "Editar" do cartão.
    this.applyGoal(goal, autoSavedMessage(goal), `auto-edit-${goal.id}`);
  }

  /** Pausar e retomar reenviam a agenda gravada, mudando só se está ligada. */
  protected toggleAuto(goal: Goal): void {
    const auto = goal.autoContribution;
    if (!auto?.accountId || this.togglingAutoId() !== null) {
      return;
    }
    this.message.set(null);
    this.togglingAutoId.set(goal.id);
    this.api
      .saveAutoContribution(goal.id, {
        accountId: auto.accountId,
        amount: auto.amount,
        frequency: auto.frequency,
        startDate: auto.startDate,
        active: !auto.active,
        version: auto.version,
      })
      .subscribe({
        next: (updated) => {
          this.togglingAutoId.set(null);
          // Pausado com a conta inativa não há "Retomar": o foco vai para o "Editar" do cartão.
          const next = updated.autoContribution;
          const action = next?.status === 'ACCOUNT_INACTIVE' && !next.active ? 'edit' : 'toggle';
          this.applyGoal(updated, autoSavedMessage(updated), `auto-${action}-${goal.id}`);
        },
        error: (err) => {
          this.togglingAutoId.set(null);
          const problem = toProblem(err);
          if (problem.code === ERROR_CODES.staleVersion) {
            this.reloadStale();
            return;
          }
          if (problem.status === 404) {
            this.reloadAfterNotFound(problem);
            return;
          }
          this.message.set(messageFor(problem));
          if (problem.code === ERROR_CODES.accountInactive) {
            this.reloadGoalsAndAccounts();
          }
        },
      });
  }

  protected askRemoveAuto(goal: Goal): void {
    this.message.set(null);
    this.removeAutoError.set(null);
    this.removingAuto.set(goal);
  }

  protected closeRemoveAuto(): void {
    if (this.removingAutoBusy()) {
      return;
    }
    this.removingAuto.set(null);
    this.removeAutoError.set(null);
  }

  protected confirmRemoveAuto(): void {
    const goal = this.removingAuto();
    if (!goal || this.removingAutoBusy()) {
      return;
    }
    this.removingAutoBusy.set(true);
    this.removeAutoError.set(null);
    const removed = (toast: string) => {
      this.removingAutoBusy.set(false);
      this.removingAuto.set(null);
      const focus = goal.status === 'ACTIVE' ? `auto-setup-${goal.id}` : `history-goal-${goal.id}`;
      this.applyGoal({ ...goal, autoContribution: undefined }, toast, focus);
    };
    this.api.removeAutoContribution(goal.id).subscribe({
      next: () => removed('Aporte automático removido.'),
      error: (err) => {
        const problem = toProblem(err);
        if (problem.status === 404) {
          removed('O aporte automático já havia sido removido.');
          return;
        }
        this.removingAutoBusy.set(false);
        this.removeAutoError.set(messageFor(problem));
      },
    });
  }

  /**
   * Mostra já a meta atualizada, leva o foco ao controle que sobrou no cartão e recarrega a lista (um aporte
   * feito ao salvar muda os totais).
   */
  private applyGoal(goal: Goal, toast: string, focusTestId: string): void {
    this.summary.update((s) => s && { ...s, items: s.items.map((g) => (g.id === goal.id ? goal : g)) });
    this.notices.toast(toast);
    this.focusWhenRendered(`[data-testid="${focusTestId}"]`);
    this.load();
  }

  /** Atalho do aviso de resgate: fecha o formulário e abre o histórico, onde o registro pode ser excluído. */
  protected openHistoryFromContribute(goal: Goal): void {
    this.closeContribute();
    this.openHistory(goal);
  }

  protected openHistory(goal: Goal): void {
    this.historyItems.set([]);
    this.historyGoal.set(goal);
    this.loadHistory(goal.id);
  }

  protected closeHistory(): void {
    this.historySeq++;
    this.historyGoal.set(null);
    this.historyItems.set([]);
    this.historyError.set(null);
  }

  protected reloadHistory(): void {
    const g = this.historyGoal();
    if (g) {
      this.loadHistory(g.id);
    }
  }

  /** `quiet`: recarga depois de uma exclusão, que mantém a lista na tela em vez de voltar ao esqueleto. */
  private loadHistory(goalId: number, quiet = false, onSettled?: () => void): void {
    const seq = ++this.historySeq;
    this.historyLoading.set(!quiet || this.historyItems().length === 0);
    this.historyError.set(null);
    this.api.listContributions(goalId).subscribe({
      next: (list) => {
        if (seq !== this.historySeq) {
          return;
        }
        this.historyItems.set(list);
        this.historyLoading.set(false);
        onSettled?.();
      },
      error: (err) => {
        if (seq !== this.historySeq) {
          return;
        }
        this.historyError.set(messageFor(toProblem(err)));
        this.historyLoading.set(false);
        onSettled?.();
      },
    });
  }
  // Texto das movimentações do histórico

  /** Nome da movimentação nas frases e nos rótulos: o saldo inicial e a anotação anterior não são "aporte". */
  private entryNoun(entry: GoalContribution): string {
    if (entry.origin === 'INITIAL') {
      return 'saldo inicial';
    }
    if (entry.origin === 'LEGACY') {
      return 'anotação anterior';
    }
    return isWithdrawal(entry) ? 'resgate' : 'aporte';
  }

  protected originLabel(entry: GoalContribution): string | null {
    switch (entry.origin) {
      case 'INITIAL':
        return 'Saldo inicial';
      case 'LEGACY':
        return 'Anotação anterior';
      case 'AUTOMATIC':
        return 'Automático';
      default:
        return null;
    }
  }

  /** Conta envolvida, dita em texto (a cor do valor não é a única pista de aporte ou resgate). */
  protected entryKind(entry: GoalContribution): string {
    if (hasNoAccount(entry)) {
      return 'Sem conta';
    }
    return `${isWithdrawal(entry) ? 'Resgate' : 'Aporte'} · conta ${this.entryAccountName(entry)}`;
  }

  private entryAccountName(entry: GoalContribution): string {
    return entry.accountName ?? this.refs.accounts().find((a) => a.id === entry.accountId)?.name ?? 'de origem';
  }

  private entryAmount(entry: GoalContribution): string {
    return formatBRL(isWithdrawal(entry) ? entry.amount.slice(1) : entry.amount);
  }

  protected entryDeleteLabel(entry: GoalContribution): string {
    return `Excluir ${this.entryNoun(entry)} de ${this.entryAmount(entry)} em ${isoToBR(entry.contributionDate)}`;
  }

  protected entryDeleteHeading(): string {
    const entry = this.deletingEntry();
    return entry ? `Excluir ${this.entryNoun(entry)}?` : 'Excluir movimentação?';
  }

  protected entryDeleteConfirmLabel(): string {
    const entry = this.deletingEntry();
    return entry ? `Excluir ${this.entryNoun(entry)}` : 'Excluir';
  }

  /** Diz para onde o dinheiro vai: a exclusão desfaz a movimentação, não faz um resgate novo. */
  protected entryDeleteEffect(entry: GoalContribution): string {
    const feminine = this.feminine(entry);
    const what = `${feminine ? 'A' : 'O'} ${this.entryNoun(entry)} de ${this.entryAmount(entry)} (${isoToBR(entry.contributionDate)})`;
    if (hasNoAccount(entry)) {
      return `${what} será removid${feminine ? 'a' : 'o'} da meta. Nenhuma conta muda.`;
    }
    const account = this.entryAccountName(entry);
    return isWithdrawal(entry)
      ? `${what} será desfeito: o valor sai da conta ${account} e volta para a meta.`
      : `${what} será desfeito: o valor volta para a conta ${account} e sai da meta.`;
  }

  // Exclusão de aporte ou resgate

  protected askDeleteEntry(entry: GoalContribution): void {
    this.deleteEntryError.set(null);
    this.deletingEntry.set(entry);
  }

  protected closeDeleteEntry(): void {
    if (this.deletingEntryBusy()) {
      return;
    }
    this.deletingEntry.set(null);
    this.deleteEntryError.set(null);
  }

  protected confirmDeleteEntry(): void {
    const entry = this.deletingEntry();
    const goal = this.historyGoal();
    if (!entry || !goal || this.deletingEntryBusy()) {
      return;
    }
    this.deletingEntryBusy.set(true);
    this.deleteEntryError.set(null);
    const fingerprint = JSON.stringify([goal.id, entry.id]);
    if (!this.entryAttempt || this.entryAttempt.fingerprint !== fingerprint) {
      const key = newIdempotencyKey();
      this.entryAttempt = key ? { key, fingerprint } : null;
    }
    this.api.deleteContribution(goal.id, entry.id, this.entryAttempt?.key).subscribe({
      next: () => {
        this.entryAttempt = null;
        this.deletingEntryBusy.set(false);
        this.deletingEntry.set(null);
        this.notices.toast(this.entryDeletedToast(entry));
        this.reloadHistoryAfterRemoval(goal.id, entry);
        this.load();
      },
      error: (err) => {
        this.deletingEntryBusy.set(false);
        const problem = toProblem(err);
        if (isDefinitiveRefusal(problem)) {
          this.entryAttempt = null;
        }
        if (problem.status === 404) {
          // Já foi excluída (outro aparelho ou reenvio): fecha o diálogo e atualiza histórico e resumo.
          this.entryAttempt = null;
          this.deletingEntry.set(null);
          this.notices.toast('Essa movimentação já havia sido excluída.');
          this.reloadHistoryAfterRemoval(goal.id, entry);
          this.load();
          return;
        }
        this.deleteEntryError.set(this.balanceMessage(problem) ?? messageFor(problem));
      },
    });
  }

  /**
   * Recarrega o histórico depois que `removed` saiu da lista e devolve o foco: o botão que abriu o diálogo
   * deixou de existir, então o foco vai para a movimentação seguinte (ou a anterior) e, se não sobrar
   * nenhuma, para o "Fechar" do painel.
   */
  private reloadHistoryAfterRemoval(goalId: number, removed: GoalContribution): void {
    const before = this.historyItems();
    const index = before.findIndex((e) => e.id === removed.id);
    const neighbours = [...before.slice(index + 1), ...before.slice(0, Math.max(index, 0)).reverse()].map((e) => e.id);
    this.loadHistory(goalId, true, () => {
      afterNextRender(() => this.focusAfterRemoval(neighbours), { injector: this.injector });
    });
  }

  private focusAfterRemoval(neighbours: number[]): void {
    const root = this.host.nativeElement;
    for (const id of neighbours) {
      const button = root.querySelector<HTMLElement>(`[data-testid="delete-contribution-${id}"]`);
      if (button) {
        button.focus();
        return;
      }
    }
    const fallback =
      root.querySelector<HTMLElement>('[data-testid^="delete-contribution-"]') ??
      root.querySelector<HTMLElement>('[role="dialog"][aria-label^="Histórico"] button[aria-label="Fechar"]');
    fallback?.focus();
  }

  private entryDeletedToast(entry: GoalContribution): string {
    const noun = this.entryNoun(entry);
    return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} excluíd${this.feminine(entry) ? 'a' : 'o'}.`;
  }

  /** "Anotação anterior" é feminino; as demais movimentações são masculinas. */
  private feminine(entry: GoalContribution): boolean {
    return entry.origin === 'LEGACY';
  }
}
