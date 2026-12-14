import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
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

function newIdempotencyKey(): string | undefined {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : undefined;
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
        <button type="button" class="gef-btn-primary" data-testid="new-goal-btn" (click)="startCreate()">
          Nova meta
        </button>
      </header>

      <div class="flex flex-wrap gap-2" role="tablist" aria-label="Filtrar metas por situação">
        @for (tab of statusTabs; track tab.value) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="statusFilter() === tab.value"
            [attr.data-testid]="'goals-tab-' + tab.value.toLowerCase()"
            class="rounded-full border px-3.5 py-1.5 text-caption font-semibold transition-colors"
            [class.border-gefinc-primary]="statusFilter() === tab.value"
            [class.bg-gefinc-primary/10]="statusFilter() === tab.value"
            [class.text-gefinc-primary]="statusFilter() === tab.value"
            [class.border-gefinc-border]="statusFilter() !== tab.value"
            [class.text-gefinc-muted]="statusFilter() !== tab.value"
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
        <gef-loading variant="cards" message="Carregando metas…" />
      } @else if (loadError()) {
        <gef-error [message]="loadError()!" [variant]="loadOffline() ? 'offline' : 'error'" (retry)="load()" />
      } @else if (summary(); as s) {
        @if (s.activeCount > 0) {
          <div class="gef-card space-y-4 p-4" data-testid="goals-summary-card">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-title-md font-semibold">
                Consolidado das metas ativas ({{ s.activeCount }})
              </h2>
              <span
                class="inline-flex items-center rounded-full border border-gefinc-primary/40 px-2.5 py-0.5 text-caption font-semibold text-gefinc-primary"
                data-testid="goals-summary-percent"
              >
                {{ formatPct(s.overallProgressPercent) }}
              </span>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <p class="text-caption text-gefinc-muted">Total acumulado</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-primary" data-testid="goals-summary-saved">
                  {{ money(s.totalSaved) }}
                </p>
              </div>
              <div>
                <p class="text-caption text-gefinc-muted">Total das metas</p>
                <p class="financial-value text-title-md font-extrabold" data-testid="goals-summary-target">
                  {{ money(s.totalTarget) }}
                </p>
              </div>
              <div>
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
              aria-label="Progresso geral das metas ativas"
            >
              <div
                class="h-full rounded-full bg-gefinc-primary-fill transition-all"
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
          <ul class="space-y-3" data-testid="goals-list">
            @for (goal of s.items; track goal.id) {
              <li class="gef-card space-y-3 p-4" [attr.data-goal-id]="goal.id">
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
                        <h3 class="truncate text-body-base font-semibold">{{ goal.name }}</h3>
                        @if (goal.paceStatus; as pace) {
                          <span
                            class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                            [attr.data-pace]="pace"
                            [class.border-gefinc-primary/40]="pace === 'AHEAD' || pace === 'ON_TRACK' || pace === 'COMPLETED'"
                            [class.text-gefinc-primary]="pace === 'AHEAD' || pace === 'ON_TRACK' || pace === 'COMPLETED'"
                            [class.border-gefinc-warning/40]="pace === 'BEHIND'"
                            [class.text-gefinc-warning]="pace === 'BEHIND'"
                            [class.border-gefinc-danger/40]="pace === 'OVERDUE'"
                            [class.bg-gefinc-danger/10]="pace === 'OVERDUE'"
                            [class.text-gefinc-danger]="pace === 'OVERDUE'"
                          >
                            {{ paceLabel(pace) }}
                          </span>
                        }
                      </div>

                      @if (goal.linkedAccountName) {
                        <p class="flex flex-wrap items-center gap-1.5 text-caption text-gefinc-muted">
                          <span>Conta: <strong class="font-medium text-gefinc-text">{{ goal.linkedAccountName }}</strong></span>
                          @if (goal.linkedAccountIncludeInBalance === false) {
                            <span
                              class="inline-flex items-center rounded-full border border-gefinc-border px-2 py-0.5 text-[11px] font-medium"
                              data-testid="outside-balance-badge"
                            >
                              Fora do Saldo Geral
                            </span>
                          }
                        </p>
                      }
                    </div>
                  </div>

                  <gef-action-menu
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
                    [attr.aria-label]="'Progresso da meta ' + goal.name"
                  >
                    <div
                      class="h-full rounded-full transition-all"
                      [style.width.%]="progressWidth(goal.progressPercent)"
                      [style.background]="goal.colorHex ?? null"
                      [class.bg-gefinc-primary-fill]="!goal.colorHex"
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

                <div class="flex flex-wrap items-center gap-2 pt-1">
                  @if (goal.status === 'ACTIVE') {
                    <button
                      type="button"
                      class="gef-btn-secondary gef-btn-sm"
                      [attr.data-testid]="'contribute-goal-' + goal.id"
                      (click)="openContribute(goal)"
                    >
                      Aportar / Resgatar
                    </button>
                  }
                  <button
                    type="button"
                    class="gef-btn-sm"
                    [attr.data-testid]="'history-goal-' + goal.id"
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
      (closed)="closeForm()"
    >
      <form class="space-y-4" [formGroup]="goalForm" (ngSubmit)="saveGoal()">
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
          />
        </div>

        <div>
          <label class="gef-label" for="goal-target">Valor-alvo</label>
          <gef-money-input inputId="goal-target" formControlName="targetAmount" />
        </div>

        @if (!editing()) {
          <div>
            <label class="gef-label" for="goal-initial">Valor inicial (opcional)</label>
            <gef-money-input inputId="goal-initial" formControlName="initialAmount" />
            <p class="mt-1 text-caption text-gefinc-muted">
              Se você já tem parte do valor guardado, informe aqui para registrar o saldo inicial.
            </p>
          </div>
        }

        <div>
          <label class="gef-label" for="goal-target-date">Prazo (opcional)</label>
          <gef-date-field inputId="goal-target-date" label="Prazo" formControlName="targetDate" />
        </div>

        <div>
          <label class="gef-label" for="goal-linked-account">Conta de reserva vinculada (opcional)</label>
          <gef-select
            inputId="goal-linked-account"
            formControlName="linkedAccountId"
            [options]="linkedAccountOptions()"
          />
          <p class="mt-1 text-caption text-gefinc-muted">
            Vincule uma conta bancária ou dinheiro para gerar transferências automáticas nos aportes e resgates.
          </p>
        </div>

        <div>
          <span class="gef-label">Ícone</span>
          <gef-icon-picker label="Ícone da meta" formControlName="icon" />
        </div>

        <div>
          <span class="gef-label">Cor</span>
          <gef-color-swatch
            label="Cor da meta"
            defaultLabel="Usar cor padrão"
            formControlName="colorHex"
          />
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="gef-btn-secondary" (click)="closeForm()">Cancelar</button>
          <button type="submit" class="gef-btn-primary" [disabled]="savingGoal() || goalForm.invalid">
            {{ savingGoal() ? 'Salvando…' : editing() ? 'Salvar alterações' : 'Criar meta' }}
          </button>
        </div>
      </form>
    </gef-sheet>

    <!-- Sheet de aporte / resgate rápido -->
    <gef-sheet
      [open]="contributeGoal() !== null"
      [heading]="contributeGoal() ? 'Movimentar: ' + contributeGoal()!.name : 'Movimentar meta'"
      (closed)="closeContribute()"
    >
      @if (contributeGoal(); as g) {
        <form class="space-y-4" [formGroup]="contributionForm" (ngSubmit)="saveContribution()">
          @if (contributionError(); as err) {
            <p class="gef-alert-error" role="alert">{{ err }}</p>
          }

          <div class="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de movimentação">
            <button
              type="button"
              role="radio"
              [attr.aria-checked]="contributionMode() === 'deposit'"
              data-testid="mode-deposit"
              class="rounded-lg border px-3 py-2 text-caption font-semibold"
              [class.border-gefinc-primary]="contributionMode() === 'deposit'"
              [class.bg-gefinc-primary/10]="contributionMode() === 'deposit'"
              [class.text-gefinc-primary]="contributionMode() === 'deposit'"
              [class.border-gefinc-border]="contributionMode() !== 'deposit'"
              (click)="contributionMode.set('deposit')"
            >
              Aportar
            </button>
            <button
              type="button"
              role="radio"
              [attr.aria-checked]="contributionMode() === 'withdraw'"
              data-testid="mode-withdraw"
              class="rounded-lg border px-3 py-2 text-caption font-semibold"
              [class.border-gefinc-danger]="contributionMode() === 'withdraw'"
              [class.bg-gefinc-danger/10]="contributionMode() === 'withdraw'"
              [class.text-gefinc-danger]="contributionMode() === 'withdraw'"
              [class.border-gefinc-border]="contributionMode() !== 'withdraw'"
              (click)="contributionMode.set('withdraw')"
            >
              Resgatar
            </button>
          </div>

          <p class="text-caption text-gefinc-muted">
            Acumulado atual: <strong class="financial-value text-gefinc-text">{{ money(g.currentAmount) }}</strong>
            de <span class="financial-value">{{ money(g.targetAmount) }}</span>
          </p>

          <div>
            <label class="gef-label" for="contrib-amount">Valor</label>
            <gef-money-input inputId="contrib-amount" formControlName="amount" />
          </div>

          <div>
            <label class="gef-label" for="contrib-date">Data</label>
            <gef-date-field inputId="contrib-date" label="Data" formControlName="contributionDate" />
          </div>

          @if (g.linkedAccountId && transferAccountOptions(g).length > 1) {
            <div>
              <label class="gef-label" for="contrib-transfer-account">
                {{ contributionMode() === 'deposit' ? 'Transferir da conta (opcional)' : 'Transferir para a conta (opcional)' }}
              </label>
              <gef-select
                inputId="contrib-transfer-account"
                formControlName="transferAccountId"
                [options]="transferAccountOptions(g)"
              />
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
            />
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" class="gef-btn-secondary" (click)="closeContribute()">Cancelar</button>
            <button type="submit" class="gef-btn-primary" [disabled]="savingContribution() || contributionForm.invalid">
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
                <p class="text-caption font-medium text-gefinc-text">
                  {{ formatDate(entry.contributionDate) }}
                  @if (entry.transferId) {
                    <span class="ml-1.5 rounded-full border border-gefinc-border px-1.5 py-0.5 text-[10px] text-gefinc-muted">
                      Transferência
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
      (confirmed)="confirmDelete()"
      (cancelled)="deletingGoal.set(null)"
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

  protected readonly money = formatBRL;
  protected readonly formatDate = isoToBR;
  protected readonly sync = formatSyncedAt;
  protected readonly paceLabel = goalPaceLabel;
  protected readonly progressWidth = goalProgressWidth;
  protected readonly formatPct = formatGoalPercent;

  constructor() {
    if (!this.refs.accountsLoaded()) {
      this.refs.refresh();
    }
    effect(() => {
      const status = this.statusFilter();
      untracked(() => this.load(status));
    });
  }

  protected selectStatus(status: GoalStatus): void {
    this.statusFilter.set(status);
  }

  protected load(status: GoalStatus = this.statusFilter()): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.loadOffline.set(false);
    this.api.list(status).subscribe({
      next: (res) => {
        this.summary.set(res);
        this.staleAt.set(this.freshness());
        this.loading.set(false);
      },
      error: (err) => {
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
        this.deletingGoal.set(goal);
        break;
    }
  }

  protected startCreate(): void {
    this.editing.set(null);
    this.formError.set(null);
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
    this.formError.set(null);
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
    this.formOpen.set(false);
    this.editing.set(null);
    this.formError.set(null);
  }

  protected saveGoal(): void {
    if (this.goalForm.invalid || this.savingGoal()) {
      return;
    }
    this.savingGoal.set(true);
    this.formError.set(null);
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
          this.formError.set(messageFor(toProblem(err)));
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
      ...(v.icon ? { icon: v.icon } : {}),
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
        this.formError.set(messageFor(toProblem(err)));
      },
    });
  }

  private changeStatus(goal: Goal, status: GoalStatus, toast: string): void {
    this.message.set(null);
    this.api.patch(goal.id, { version: goal.version, status }).subscribe({
      next: () => {
        this.notices.toast(toast);
        this.load();
      },
      error: (err) => {
        this.message.set(messageFor(toProblem(err)));
      },
    });
  }

  protected confirmDelete(): void {
    const target = this.deletingGoal();
    if (!target || this.deletingBusy()) {
      return;
    }
    this.deletingBusy.set(true);
    this.api.delete(target.id).subscribe({
      next: () => {
        this.deletingBusy.set(false);
        this.deletingGoal.set(null);
        this.notices.toast('Meta excluída.');
        this.load();
      },
      error: (err) => {
        this.deletingBusy.set(false);
        this.deletingGoal.set(null);
        this.message.set(messageFor(toProblem(err)));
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

  protected openContribute(goal: Goal): void {
    this.contributeGoal.set(goal);
    this.contributionMode.set('deposit');
    this.contributionError.set(null);
    this.contributionForm.reset({
      amount: '',
      contributionDate: todayIso(),
      transferAccountId: '',
      note: '',
    });
  }

  protected closeContribute(): void {
    this.contributeGoal.set(null);
    this.contributionError.set(null);
  }

  protected saveContribution(): void {
    const goal = this.contributeGoal();
    if (!goal || this.contributionForm.invalid || this.savingContribution()) {
      return;
    }
    this.savingContribution.set(true);
    this.contributionError.set(null);
    const v = this.contributionForm.getRawValue();
    const signedAmount = this.contributionMode() === 'withdraw' ? `-${v.amount}` : v.amount;
    const input: GoalContributionInput = {
      amount: signedAmount,
      contributionDate: v.contributionDate,
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
      ...(v.transferAccountId ? { transferAccountId: Number(v.transferAccountId) } : {}),
    };

    this.api.addContribution(goal.id, input, newIdempotencyKey()).subscribe({
      next: () => {
        this.savingContribution.set(false);
        this.closeContribute();
        this.notices.toast(
          this.contributionMode() === 'deposit' ? 'Aporte registrado.' : 'Resgate registrado.',
        );
        this.load();
      },
      error: (err) => {
        this.savingContribution.set(false);
        this.contributionError.set(messageFor(toProblem(err)));
      },
    });
  }

  protected openHistory(goal: Goal): void {
    this.historyGoal.set(goal);
    this.loadHistory(goal.id);
  }

  protected closeHistory(): void {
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
    this.historyLoading.set(true);
    this.historyError.set(null);
    this.api.listContributions(goalId).subscribe({
      next: (list) => {
        this.historyItems.set(list);
        this.historyLoading.set(false);
      },
      error: (err) => {
        this.historyError.set(messageFor(toProblem(err)));
        this.historyLoading.set(false);
      },
    });
  }
}
