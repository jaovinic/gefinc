import { Component, OnInit, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import type {
  BudgetStatus,
  CardLimitStatus,
  PurchaseSimulationInput,
  PurchaseSimulationResult,
  SimulationVerdict,
} from '@gefinc/core-models';
import { formatBRL, isoToBR, monthLabelBR, todayIso } from '@gefinc/utils';
import { AccountPicker } from '../accounts/account-picker';
import { ReferenceData, SimulationsApi, messageFor, toProblem } from '../api';
import { CashflowChart, type CashflowChartPoint } from '../charts/cashflow-chart';
import { DateField } from '../date-field/date-field';
import { Icon } from '../icons/icon';
import { APP_PATHS } from '../layout/app-paths';
import { MoneyInput } from '../money-input/money-input';
import { Select, type SelectOption } from '../select/select';
import { TransactionPrefillService } from '../transactions/transaction-prefill.service';

const INSTALLMENT_OPTIONS: SelectOption[] = Array.from({ length: 24 }, (_, idx) => {
  const n = idx + 1;
  return { value: String(n), label: n === 1 ? 'À vista (1x)' : `${n}x` };
});

/**
 * Simulador "Posso comprar isso?": avalia o impacto de uma compra no limite do cartão,
 * orçamento mensal, fluxo de caixa projetado ("Antes × Depois") e comprometimento de renda,
 * com conversão em 1 clique para lançamento real.
 */
@Component({
  selector: 'gef-purchase-simulator',
  imports: [AccountPicker, CashflowChart, DateField, Icon, MoneyInput, ReactiveFormsModule, Select],
  host: { class: 'block' },
  template: `
    <div class="space-y-5">
      <form class="space-y-4" [formGroup]="form" (ngSubmit)="submit()">
        @if (error()) {
          <div class="gef-alert-error" role="alert">{{ error() }}</div>
        }

        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <gef-money-input inputId="simAmount" label="Valor total da compra" formControlName="amount" />
            @if (serverErrors()['amount']; as msg) {
              <p class="gef-field-error">{{ msg }}</p>
            }
          </div>
          <div>
            <gef-select label="Parcelas" [options]="installmentOptions" formControlName="installments" />
            @if (serverErrors()['installments']; as msg) {
              <p class="gef-field-error">{{ msg }}</p>
            }
          </div>
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <gef-account-picker
              label="Conta ou cartão"
              [accounts]="activeAccounts()"
              formControlName="accountId"
            />
            @if (serverErrors()['accountId']; as msg) {
              <p class="gef-field-error">{{ msg }}</p>
            }
          </div>
          <div>
            <gef-select
              label="Categoria"
              [options]="categoryOptions()"
              formControlName="categoryId"
            />
            @if (serverErrors()['categoryId']; as msg) {
              <p class="gef-field-error">{{ msg }}</p>
            }
          </div>
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <gef-date-field inputId="simPurchaseDate" label="Data da compra" formControlName="purchaseDate" />
          @if (!isCardSelected()) {
            <gef-date-field
              inputId="simFirstDueDate"
              label="Primeiro vencimento (opcional)"
              formControlName="firstDueDate"
            />
          }
        </div>

        <div>
          <label class="gef-label" for="simDescription">Descrição (opcional)</label>
          <input
            id="simDescription"
            type="text"
            class="gef-input"
            maxlength="120"
            formControlName="description"
            placeholder="Ex.: Notebook, viagem, sofá…"
          />
        </div>

        <div class="flex flex-wrap justify-end gap-3">
          <button
            type="submit"
            class="gef-btn-primary flex items-center gap-2"
            data-testid="simulate-submit"
            [disabled]="busy() || !canSubmit()"
          >
            <gef-icon name="calculator" [size]="18" />
            {{ busy() ? 'Simulando…' : 'Simular compra' }}
          </button>
        </div>
      </form>

      @if (result(); as res) {
        <div class="space-y-4" data-testid="simulation-result">
          <!-- Semáforo -->
          <div
            class="gef-card border-2 p-4"
            role="status"
            aria-live="polite"
            data-testid="simulation-verdict"
            [class.border-gefinc-primary]="res.verdict === 'SAFE'"
            [class.bg-gefinc-primary/10]="res.verdict === 'SAFE'"
            [class.border-gefinc-warning]="res.verdict === 'CAUTION'"
            [class.bg-gefinc-warning/10]="res.verdict === 'CAUTION'"
            [class.border-gefinc-danger]="res.verdict === 'RISK'"
            [class.bg-gefinc-danger/10]="res.verdict === 'RISK'"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <gef-icon
                  [name]="verdictIcon(res.verdict)"
                  [size]="22"
                  [class.text-gefinc-primary]="res.verdict === 'SAFE'"
                  [class.text-gefinc-warning]="res.verdict === 'CAUTION'"
                  [class.text-gefinc-danger]="res.verdict === 'RISK'"
                />
                <span
                  class="text-title-sm font-bold"
                  [class.text-gefinc-primary]="res.verdict === 'SAFE'"
                  [class.text-gefinc-warning]="res.verdict === 'CAUTION'"
                  [class.text-gefinc-danger]="res.verdict === 'RISK'"
                >
                  {{ verdictLabel(res.verdict) }}
                </span>
              </div>
              <button
                type="button"
                class="gef-btn-primary flex items-center gap-2"
                data-testid="register-simulated-btn"
                (click)="registerAsTransaction()"
              >
                <gef-icon name="plus" [size]="16" />Registrar este lançamento
              </button>
            </div>
            <p class="mt-2 text-body-base">{{ res.summary }}</p>

            @if (res.alerts.length > 0) {
              <ul class="mt-3 space-y-1.5 text-caption" data-testid="simulation-alerts">
                @for (alert of res.alerts; track alert.code) {
                  <li class="flex items-start gap-2">
                    <gef-icon
                      [name]="verdictIcon(alert.severity)"
                      [size]="14"
                      class="mt-0.5 shrink-0"
                      [class.text-gefinc-primary]="alert.severity === 'SAFE'"
                      [class.text-gefinc-warning]="alert.severity === 'CAUTION'"
                      [class.text-gefinc-danger]="alert.severity === 'RISK'"
                    />
                    <span>{{ alert.message }}</span>
                  </li>
                }
              </ul>
            }
          </div>

          <!-- Grid de impactos -->
          <div class="grid gap-4 md:grid-cols-2">
            @if (res.cardLimitImpact; as card) {
              <div class="gef-card space-y-2 p-4" data-testid="card-limit-impact">
                <div class="flex items-center justify-between gap-2">
                  <h3 class="text-body-base font-semibold">Limite do cartão · {{ card.accountName }}</h3>
                  <span
                    class="rounded-full border px-2 py-0.5 text-caption font-semibold"
                    [class.border-gefinc-primary/40]="card.status === 'OK' || card.status === 'NO_LIMIT'"
                    [class.text-gefinc-primary]="card.status === 'OK' || card.status === 'NO_LIMIT'"
                    [class.border-gefinc-warning/40]="card.status === 'WARNING'"
                    [class.text-gefinc-warning]="card.status === 'WARNING'"
                    [class.border-gefinc-danger/40]="card.status === 'EXCEEDED'"
                    [class.text-gefinc-danger]="card.status === 'EXCEEDED'"
                  >
                    {{ cardStatusLabel(card.status) }}
                  </span>
                </div>
                <dl class="grid grid-cols-2 gap-2 text-caption">
                  <div>
                    <dt class="text-gefinc-muted">Usado antes → depois</dt>
                    <dd class="financial-value font-semibold">
                      {{ money(card.usedBefore) }} → {{ money(card.usedAfter) }}
                    </dd>
                  </div>
                  @if (card.creditLimit) {
                    <div>
                      <dt class="text-gefinc-muted">Disponível depois</dt>
                      <dd
                        class="financial-value font-semibold"
                        [class.text-gefinc-danger]="card.availableAfter?.startsWith('-')"
                      >
                        {{ money(card.availableAfter ?? '0.00') }}
                      </dd>
                    </div>
                    <div class="col-span-2">
                      <dt class="text-gefinc-muted">Uso do limite</dt>
                      <dd class="financial-value font-semibold">
                        {{ card.usagePercentBefore }}% → {{ card.usagePercentAfter }}% (de {{ money(card.creditLimit) }})
                      </dd>
                    </div>
                  } @else {
                    <div>
                      <dt class="text-gefinc-muted">Limite configurado</dt>
                      <dd class="font-semibold text-gefinc-muted">Não informado</dd>
                    </div>
                  }
                </dl>
              </div>
            }

            <div class="gef-card space-y-2 p-4" data-testid="income-commitment-impact">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-body-base font-semibold">
                  Comprometimento de renda · {{ monthLabel(res.incomeCommitmentImpact.month) }}
                </h3>
                <span
                  class="rounded-full border px-2 py-0.5 text-caption font-semibold"
                  [class.border-gefinc-primary/40]="res.incomeCommitmentImpact.verdict === 'SAFE'"
                  [class.text-gefinc-primary]="res.incomeCommitmentImpact.verdict === 'SAFE'"
                  [class.border-gefinc-warning/40]="res.incomeCommitmentImpact.verdict === 'CAUTION'"
                  [class.text-gefinc-warning]="res.incomeCommitmentImpact.verdict === 'CAUTION'"
                  [class.border-gefinc-danger/40]="res.incomeCommitmentImpact.verdict === 'RISK'"
                  [class.text-gefinc-danger]="res.incomeCommitmentImpact.verdict === 'RISK'"
                >
                  @if (res.incomeCommitmentImpact.ratioAfter !== null && res.incomeCommitmentImpact.ratioAfter !== undefined) {
                    {{ res.incomeCommitmentImpact.ratioAfter }}%
                  } @else {
                    Sem receita
                  }
                </span>
              </div>
              <dl class="grid grid-cols-2 gap-2 text-caption">
                <div>
                  <dt class="text-gefinc-muted">Receita prevista</dt>
                  <dd class="financial-value font-semibold">{{ money(res.incomeCommitmentImpact.totalIncome) }}</dd>
                </div>
                <div>
                  <dt class="text-gefinc-muted">Margem livre depois</dt>
                  <dd
                    class="financial-value font-semibold"
                    [class.text-gefinc-danger]="res.incomeCommitmentImpact.freeMarginAfter.startsWith('-')"
                  >
                    {{ money(res.incomeCommitmentImpact.freeMarginAfter) }}
                  </dd>
                </div>
                <div class="col-span-2">
                  <dt class="text-gefinc-muted">Comprometido antes → depois</dt>
                  <dd class="financial-value font-semibold">
                    {{ money(res.incomeCommitmentImpact.committedBefore) }} → {{ money(res.incomeCommitmentImpact.committedAfter) }}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          @if (res.budgetImpact; as budget) {
            <div class="gef-card space-y-2 p-4" data-testid="budget-impact">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-body-base font-semibold">Orçamento · {{ budget.categoryName }}</h3>
                <span
                  class="rounded-full border px-2 py-0.5 text-caption font-semibold"
                  [class.border-gefinc-primary/40]="budget.worstStatus === 'OK'"
                  [class.text-gefinc-primary]="budget.worstStatus === 'OK'"
                  [class.border-gefinc-warning/40]="budget.worstStatus === 'WARNING'"
                  [class.text-gefinc-warning]="budget.worstStatus === 'WARNING'"
                  [class.border-gefinc-danger/40]="budget.worstStatus === 'EXCEEDED'"
                  [class.text-gefinc-danger]="budget.worstStatus === 'EXCEEDED'"
                >
                  {{ budgetStatusLabel(budget.worstStatus) }}
                </span>
              </div>
              <ul class="divide-y divide-gefinc-border text-caption">
                @for (m of budget.months; track m.month) {
                  <li class="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span class="font-medium">{{ monthLabel(m.month) }}</span>
                    <span class="financial-value">
                      {{ money(m.spentBefore) }} → <strong>{{ money(m.spentAfter) }}</strong> / {{ money(m.limitAmount) }}
                      ({{ m.usagePercentAfter }}%)
                    </span>
                  </li>
                }
              </ul>
            </div>
          }

          <!-- Fluxo de caixa projetado Antes x Depois -->
          <div class="gef-card space-y-3 p-4" data-testid="cashflow-impact">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-body-base font-semibold">Fluxo de caixa projetado (Antes × Depois)</h3>
              <div class="flex items-center gap-3 text-caption text-gefinc-muted">
                <span>--- Sem a compra</span>
                <span class="font-semibold text-gefinc-primary">— Com a compra</span>
              </div>
            </div>
            <gef-cashflow-chart
              [points]="cashflowBeforePoints()"
              [comparisonPoints]="cashflowAfterPoints()"
              baselineLabel="Sem a compra"
              comparisonLabel="Com a compra"
              [compact]="compact()"
            />
            <div class="flex flex-wrap justify-between gap-2 text-caption">
              <span>
                Menor saldo antes:
                <strong class="financial-value">{{ money(res.cashflowImpact.lowestBalanceBefore) }}</strong>
              </span>
              <span>
                Menor saldo depois:
                <strong
                  class="financial-value"
                  [class.text-gefinc-danger]="res.cashflowImpact.goesNegative"
                >
                  {{ money(res.cashflowImpact.lowestBalanceAfter) }}
                </strong>
                em {{ monthLabel(res.cashflowImpact.lowestBalanceMonthAfter) }}
              </span>
            </div>
          </div>

          @if (res.installments.length > 1) {
            <div class="gef-card space-y-2 p-4" data-testid="simulated-installments">
              <h3 class="text-body-base font-semibold">Parcelas simuladas ({{ res.installments.length }}x)</h3>
              <div class="overflow-x-auto rounded-lg border border-gefinc-border">
                <table class="w-full text-left text-caption">
                  <thead class="uppercase text-gefinc-muted">
                    <tr>
                      <th class="px-3 py-2">Parcela</th>
                      <th class="px-3 py-2">Vencimento</th>
                      <th class="px-3 py-2 text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (inst of res.installments; track inst.number) {
                      <tr class="border-t border-gefinc-border">
                        <td class="px-3 py-1.5">{{ inst.number }}/{{ res.installments.length }}</td>
                        <td class="px-3 py-1.5">{{ formatDate(inst.dueDate) }}</td>
                        <td class="financial-value px-3 py-1.5 text-right">{{ money(inst.amount) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class PurchaseSimulator implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(SimulationsApi);
  private readonly router = inject(Router);
  private readonly paths = inject(APP_PATHS);
  private readonly prefill = inject(TransactionPrefillService);
  protected readonly reference = inject(ReferenceData);

  readonly compact = input(false);
  readonly registered = output<void>();

  protected readonly installmentOptions = INSTALLMENT_OPTIONS;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly serverErrors = signal<Record<string, string>>({});
  protected readonly result = signal<PurchaseSimulationResult | null>(null);

  protected readonly form = this.fb.nonNullable.group({
    amount: this.fb.control<string | null>(null, [Validators.required]),
    installments: [1],
    accountId: [0],
    categoryId: [0],
    purchaseDate: [todayIso(), [Validators.required]],
    firstDueDate: [''],
    description: ['', [Validators.maxLength(120)]],
  });

  protected readonly activeAccounts = computed(() => this.reference.accounts().filter((a) => a.active));
  protected readonly expenseCategories = computed(() =>
    this.reference.categories().filter((c) => c.type === 'EXPENSE'),
  );
  protected readonly categoryOptions = computed<SelectOption[]>(() =>
    this.expenseCategories().map((c) => ({ value: String(c.id), label: c.name })),
  );

  private readonly selectedAccountId = signal(0);
  protected readonly isCardSelected = computed(
    () => this.reference.account(this.selectedAccountId())?.type === 'CREDIT_CARD',
  );

  protected readonly cashflowBeforePoints = computed<CashflowChartPoint[]>(() =>
    (this.result()?.cashflowImpact.months ?? []).map((m) => ({
      label: monthLabelBR(m.month),
      value: Number(m.projectedEndBalanceBefore),
    })),
  );
  protected readonly cashflowAfterPoints = computed<CashflowChartPoint[]>(() =>
    (this.result()?.cashflowImpact.months ?? []).map((m) => ({
      label: monthLabelBR(m.month),
      value: Number(m.projectedEndBalanceAfter),
    })),
  );

  constructor() {
    this.form.controls.accountId.valueChanges.subscribe((id) => this.selectedAccountId.set(Number(id)));

    effect(() => {
      const accounts = this.activeAccounts();
      if (accounts.length > 0 && !this.form.controls.accountId.value) {
        this.form.controls.accountId.setValue(accounts[0].id);
        this.selectedAccountId.set(accounts[0].id);
      }
    });

    effect(() => {
      const cats = this.expenseCategories();
      if (cats.length > 0 && !this.form.controls.categoryId.value) {
        this.form.controls.categoryId.setValue(cats[0].id);
      }
    });
  }

  ngOnInit(): void {
    this.reference.refresh();
  }

  protected canSubmit(): boolean {
    const raw = this.form.getRawValue();
    return !!raw.amount && Number(raw.amount) > 0 && Number(raw.accountId) > 0 && Number(raw.categoryId) > 0;
  }

  protected submit(): void {
    this.error.set(null);
    this.serverErrors.set({});
    const raw = this.form.getRawValue();
    if (!raw.amount || Number(raw.amount) <= 0) {
      this.error.set('Informe um valor maior que zero.');
      return;
    }

    const accountId = Number(raw.accountId);
    const categoryId = Number(raw.categoryId);
    const installments = Math.max(1, Math.min(24, Number(raw.installments) || 1));
    const account = this.reference.account(accountId);

    const payload: PurchaseSimulationInput = {
      amount: raw.amount,
      installments,
      accountId,
      categoryId,
      purchaseDate: raw.purchaseDate || todayIso(),
      firstDueDate: account?.type === 'CREDIT_CARD' ? null : raw.firstDueDate || null,
      description: raw.description.trim() || null,
    };

    this.busy.set(true);
    this.api.simulatePurchase(payload).subscribe({
      next: (res) => {
        this.busy.set(false);
        this.result.set(res);
      },
      error: (err) => {
        this.busy.set(false);
        const problem = toProblem(err);
        this.serverErrors.set(problem.fieldErrors);
        this.error.set(messageFor(problem));
      },
    });
  }

  protected registerAsTransaction(): void {
    const raw = this.form.getRawValue();
    const accountId = Number(raw.accountId);
    const categoryId = Number(raw.categoryId);
    const installments = Math.max(1, Math.min(24, Number(raw.installments) || 1));
    const account = this.reference.account(accountId);
    if (!raw.amount || !accountId || !categoryId) {
      return;
    }

    this.prefill.set({
      kind: 'EXPENSE',
      recurrenceType: installments > 1 ? 'INSTALLMENT' : 'VARIABLE',
      amount: raw.amount,
      installments,
      accountId,
      categoryId,
      purchaseDate: raw.purchaseDate || todayIso(),
      firstDueDate: account?.type === 'CREDIT_CARD' ? null : raw.firstDueDate || raw.purchaseDate || todayIso(),
      description: raw.description.trim() || null,
    });

    this.registered.emit();

    const mobileNewEntry = this.paths.newEntry;
    const canUseMobileNewEntry =
      !!mobileNewEntry &&
      (installments === 1 || account?.type === 'CREDIT_CARD' || account?.type === 'STORE_CREDIT');
    void this.router.navigateByUrl(canUseMobileNewEntry ? mobileNewEntry : this.paths.transactions);
  }

  protected money(value: string): string {
    return formatBRL(value);
  }

  protected monthLabel(month: string): string {
    return monthLabelBR(month);
  }

  protected formatDate(iso: string): string {
    return isoToBR(iso);
  }

  protected verdictLabel(verdict: SimulationVerdict): string {
    switch (verdict) {
      case 'SAFE':
        return 'Pode comprar';
      case 'CAUTION':
        return 'Atenção';
      case 'RISK':
        return 'Alto risco';
    }
  }

  protected verdictIcon(verdict: SimulationVerdict): string {
    switch (verdict) {
      case 'SAFE':
        return 'check';
      case 'CAUTION':
        return 'alert';
      case 'RISK':
        return 'alert';
    }
  }

  protected cardStatusLabel(status: CardLimitStatus): string {
    switch (status) {
      case 'OK':
        return 'Dentro do limite';
      case 'WARNING':
        return 'Próximo do limite';
      case 'EXCEEDED':
        return 'Limite excedido';
      case 'NO_LIMIT':
        return 'Sem limite';
    }
  }

  protected budgetStatusLabel(status: BudgetStatus): string {
    switch (status) {
      case 'OK':
        return 'Dentro do orçamento';
      case 'WARNING':
        return 'Atenção (≥ 80%)';
      case 'EXCEEDED':
        return 'Orçamento excedido';
    }
  }
}
