import { Component, computed, effect, inject, signal, untracked, type WritableSignal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import type {
  Account,
  AccountIcon,
  Goal,
  GoalContribution,
  GoalContributionInput,
  GoalInput,
  GoalPatch,
  GoalStatus,
  GoalsSummary,
} from '@gefinc/core-models';
import { ERROR_CODES } from '@gefinc/core-models';
import { formatBRL, isoToBR, todayIso } from '@gefinc/utils';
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
import { formatGoalPercent, goalPaceLabel, goalProgressWidth } from './goal-pace';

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

type GoalField = 'name' | 'targetAmount' | 'initialAmount' | 'targetDate' | 'linkedAccountId' | 'icon' | 'colorHex';
type ContributionField = 'amount' | 'contributionDate' | 'transferAccountId' | 'note';

/**
 * Separa os erros do servidor entre os campos que a tela mostra e o alerta geral. Sem campo
 * correspondente, o alerta leva a primeira mensagem; senão o texto genérico do problema.
 */
function fieldFeedback(
  problem: ApiProblem,
  visible: readonly string[],
  aliases: Readonly<Record<string, string>> = {},
): { fields: Record<string, string>; message: string } {
  const fields: Record<string, string> = {};
  let unmatched: string | null = null;
  for (const [field, message] of Object.entries(problem.fieldErrors)) {
    const target = aliases[field] ?? field;
    if (visible.includes(target)) {
      fields[target] ??= message;
    } else {
      unmatched ??= message;
    }
  }
  return { fields, message: unmatched ?? messageFor(problem) };
}

/**
 * Metas financeiras e Caixinhas / Reservas: criação, edição, conclusão, arquivamento, exclusão,
 * aportes/resgates com transferência opcional entre contas e histórico de movimentações.
 */
@Component({
  selector: 'gef-goals-page',
  host: { class: 'block' },
  imports: [
    ReactiveFormsModule,
    ActionMenu,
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

                      @if (goal.linkedAccountName) {
                        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-gefinc-muted">
                          <span class="min-w-0 break-words">Conta: <strong class="font-medium text-gefinc-text">{{ goal.linkedAccountName }}</strong></span>
                          @if (goal.linkedAccountIncludeInBalance === false) {
                            <span class="inline-flex items-center gap-1 whitespace-nowrap" data-testid="outside-balance-badge">
                              <gef-icon name="eye-off" [size]="14" />Fora do Saldo Geral
                            </span>
                          }
                        </p>
                      }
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
              <p class="mt-1 text-caption text-gefinc-muted">
                Se você já tem parte do valor guardado, informe aqui para registrar o saldo inicial.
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
            <gef-select
              label="Conta de reserva vinculada (opcional)"
              formControlName="linkedAccountId"
              [options]="linkedAccountOptions()"
              [invalid]="!!goalError('linkedAccountId')"
              [describedBy]="goalError('linkedAccountId') ? 'goal-linked-account-error' : ''"
            />
            @if (goalError('linkedAccountId'); as text) {
              <p class="gef-field-error" id="goal-linked-account-error" data-testid="error-linkedAccountId">{{ text }}</p>
            }
            <p class="mt-1 text-caption text-gefinc-muted">
              Vincule uma conta bancária ou dinheiro para gerar transferências automáticas nos aportes e resgates.
            </p>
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

          <div>
            <gef-date-field
              inputId="contrib-date"
              label="Data"
              formControlName="contributionDate"
              [describedBy]="contributionFieldError('contributionDate') ? 'contrib-date-error' : null"
            />
            @if (contributionFieldError('contributionDate'); as text) {
              <p class="gef-field-error" id="contrib-date-error" data-testid="error-contributionDate">{{ text }}</p>
            }
          </div>

          @if (showsTransfer(g)) {
            <div>
              <gef-select
                [label]="contributionMode() === 'deposit' ? 'Transferir da conta (opcional)' : 'Transferir para a conta (opcional)'"
                formControlName="transferAccountId"
                [options]="transferAccountOptions(g)"
                [invalid]="!!contributionFieldError('transferAccountId')"
                [describedBy]="contributionFieldError('transferAccountId') ? 'contrib-transfer-error' : ''"
              />
              @if (contributionFieldError('transferAccountId'); as text) {
                <p class="gef-field-error" id="contrib-transfer-error" data-testid="error-transferAccountId">{{ text }}</p>
              }
              <p class="mt-1 text-caption text-gefinc-muted">
                Cria uma transferência automática com {{ g.linkedAccountName }} sem alterar receitas ou despesas.
              </p>
            </div>
          }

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
            <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="savingContribution()">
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
            <li class="flex items-start justify-between gap-3 py-3">
              <div class="min-w-0 space-y-0.5">
                <p class="flex flex-wrap items-center gap-1.5 text-caption font-medium text-gefinc-text">
                  {{ formatDate(entry.contributionDate) }}
                  @if (entry.transferId) {
                    <span class="gef-badge border-gefinc-border text-gefinc-muted">
                      <gef-icon name="transfer" [size]="14" />Transferência
                    </span>
                  }
                </p>
                @if (entry.note) {
                  <p class="truncate text-caption text-gefinc-muted">{{ entry.note }}</p>
                }
              </div>
              <span
                class="financial-value shrink-0 text-body-base font-bold"
                [class.text-gefinc-primary]="!entry.amount.startsWith('-')"
                [class.text-gefinc-danger]="entry.amount.startsWith('-')"
              >
                {{ entry.amount.startsWith('-') ? '-' + money(entry.amount.slice(1)) : '+' + money(entry.amount) }}
              </span>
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
      (confirmed)="confirmDelete()"
      (cancelled)="closeDelete()"
    >
      @if (deletingGoal(); as g) {
        <p>
          A meta "{{ g.name }}" e todo o histórico de aportes/resgates serão removidos. Transferências já criadas nas contas permanecem preservadas.
        </p>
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

  protected readonly eligibleAccounts = computed(() =>
    this.refs.accounts().filter((a) => a.active && holdsBalance(a)),
  );
  protected readonly linkedAccountOptions = computed<SelectOption[]>(() => [
    { value: '', label: 'Sem conta vinculada' },
    ...this.eligibleAccounts().map((a) => ({
      value: String(a.id),
      label: a.includeInBalance ? a.name : `${a.name} (Fora do Saldo Geral)`,
    })),
  ]);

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
    linkedAccountId: [''],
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
  protected readonly contributionForm = this.fb.nonNullable.group({
    amount: ['', [positiveAmount]],
    contributionDate: [todayIso(), [Validators.required]],
    transferAccountId: [''],
    note: ['', [Validators.maxLength(120)]],
  });

  // Sheet histórico
  protected readonly historyGoal = signal<Goal | null>(null);
  protected readonly historyItems = signal<GoalContribution[]>([]);
  protected readonly historyLoading = signal(false);
  protected readonly historyError = signal<string | null>(null);

  // Confirmação de exclusão
  protected readonly deletingGoal = signal<Goal | null>(null);
  protected readonly deletingBusy = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  /** Só a resposta da carga mais recente vale (troca rápida de aba ou de meta). */
  private loadSeq = 0;
  private historySeq = 0;

  protected readonly money = formatBRL;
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
        this.staleAt.set(this.freshness());
        this.loading.set(false);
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
      linkedAccountId: '',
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
      linkedAccountId: goal.linkedAccountId ? String(goal.linkedAccountId) : '',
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
        ...(v.linkedAccountId ? { linkedAccountId: Number(v.linkedAccountId) } : {}),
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
      ...(v.linkedAccountId
        ? { linkedAccountId: Number(v.linkedAccountId) }
        : editing.linkedAccountId
          ? { clearLinkedAccount: true }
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
        this.showGoalProblem(problem);
      },
    });
  }

  private showGoalProblem(problem: ApiProblem): void {
    const visible: GoalField[] = ['name', 'targetAmount', 'targetDate', 'linkedAccountId', 'icon', 'colorHex'];
    const feedback = fieldFeedback(problem, this.editing() ? visible : [...visible, 'initialAmount']);
    this.goalServerErrors.set(feedback.fields);
    this.formError.set(feedback.message);
  }

  /** Versão desatualizada: repetir o envio falharia sempre; a lista volta atualizada. */
  private reloadStale(): void {
    this.message.set('Esta meta foi alterada em outro dispositivo. Recarregamos a lista com a versão atual; tente de novo.');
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
        this.deleteError.set(messageFor(toProblem(err)));
      },
    });
  }

  protected transferAccountOptions(goal: Goal): SelectOption[] {
    const others = this.eligibleAccounts().filter((a) => a.id !== goal.linkedAccountId);
    return [
      { value: '', label: 'Não movimentar saldo de conta' },
      ...others.map((a) => ({ value: String(a.id), label: a.name })),
    ];
  }

  protected showsTransfer(goal: Goal): boolean {
    return !!goal.linkedAccountId && this.transferAccountOptions(goal).length > 1;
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
    this.contributionForm.reset({
      amount: '',
      contributionDate: todayIso(),
      transferAccountId: '',
      note: '',
    });
  }

  protected closeContribute(): void {
    if (this.savingContribution()) {
      return;
    }
    this.contributeGoal.set(null);
    this.contributionError.set(null);
  }

  protected selectContributionMode(mode: 'deposit' | 'withdraw'): void {
    this.contributionMode.set(mode);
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
    if (!control.touched || control.valid) {
      return null;
    }
    if (field === 'amount') {
      return 'Informe um valor maior que zero.';
    }
    return field === 'contributionDate' && !control.hasError('date') ? 'Informe a data.' : null;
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
      contributionDate: v.contributionDate,
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
      ...(v.transferAccountId ? { transferAccountId: Number(v.transferAccountId) } : {}),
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
        // Resposta definitiva (4xx): a mesma chave repetiria o erro guardado. Sem resposta, com falha do
        // servidor, ainda em processamento ou recusado antes de chegar à operação (401, 429), o reenvio
        // precisa da mesma chave para não duplicar o aporte.
        const refusedBeforeRunning = problem.status === 401 || problem.status === 429;
        if (
          problem.status >= 400 &&
          problem.status < 500 &&
          !refusedBeforeRunning &&
          problem.code !== 'IDEMPOTENCY_IN_PROGRESS'
        ) {
          this.attempt = null;
        }
        const visible: ContributionField[] = ['amount', 'contributionDate', 'note'];
        const feedback = fieldFeedback(
          problem,
          this.showsTransfer(goal) ? [...visible, 'transferAccountId'] : visible,
          { fromAccountId: 'transferAccountId', toAccountId: 'transferAccountId' },
        );
        this.contributionServerErrors.set(feedback.fields);
        this.contributionError.set(feedback.message);
      },
    });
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

  private loadHistory(goalId: number): void {
    const seq = ++this.historySeq;
    this.historyLoading.set(true);
    this.historyError.set(null);
    this.api.listContributions(goalId).subscribe({
      next: (list) => {
        if (seq !== this.historySeq) {
          return;
        }
        this.historyItems.set(list);
        this.historyLoading.set(false);
      },
      error: (err) => {
        if (seq !== this.historySeq) {
          return;
        }
        this.historyError.set(messageFor(toProblem(err)));
        this.historyLoading.set(false);
      },
    });
  }
}
