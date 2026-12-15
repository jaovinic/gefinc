import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import type { BudgetScope, BudgetsSummary, Category, CategoryBudgetItem } from '@gefinc/core-models';
import { currentMonth, formatBRL, monthLabelBR } from '@gefinc/utils';
import { ActionMenu, type ActionMenuItem } from '../action-menu/action-menu';
import {
  BudgetsApi,
  DATA_FRESHNESS,
  NoticeService,
  ReferenceData,
  formatSyncedAt,
  isOfflineProblem,
  messageFor,
  toProblem,
} from '../api';
import { Icon } from '../icons/icon';
import { ConfirmDialog } from '../layout/confirm-dialog';
import { Sheet } from '../layout/sheet';
import { MoneyInput } from '../money-input/money-input';
import { MonthPicker } from '../month-picker/month-picker';
import { Select, type SelectOption } from '../select/select';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { Viewport } from '../viewport/viewport';
import { budgetProgressWidth, budgetStatusLabel, formatUsagePercent } from './budget-status';

function positiveAmount(control: AbstractControl): ValidationErrors | null {
  const value = control.value as string | null;
  return !value || !/[1-9]/.test(value) ? { positive: true } : null;
}

/**
 * Orçamentos mensais por categoria de despesa: permite definir tetos recorrentes (padrão) ou
 * sobrescritas pontuais para um mês específico, e acompanhar o consumo com faixas de alerta.
 */
@Component({
  selector: 'gef-budgets-page',
  host: { class: 'block' },
  imports: [
    ReactiveFormsModule,
    ActionMenu,
    ConfirmDialog,
    EmptyView,
    ErrorView,
    Icon,
    LoadingView,
    MoneyInput,
    MonthPicker,
    NgTemplateOutlet,
    Select,
    Sheet,
  ],
  template: `
    <section class="space-y-6">
      <header class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <h1 class="text-title-lg font-bold">Orçamentos</h1>
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
          <gef-month-picker [(value)]="month" />
          <button
            type="button"
            class="gef-btn-primary flex items-center justify-center gap-2 sm:w-auto"
            data-testid="new-budget-btn"
            [disabled]="!summary() || !!loadError() || expenseCategories().length === 0"
            (click)="startCreate()"
          >
            <gef-icon name="plus" [size]="18" />Definir orçamento
          </button>
        </div>
      </header>

      @if (message(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      }

      @if (loading()) {
        <gef-loading variant="list" message="Carregando orçamentos…" />
      } @else if (loadError()) {
        <gef-error [message]="loadError()!" [variant]="loadOffline() ? 'offline' : 'error'" (retry)="load()" />
      } @else if (summary(); as s) {
        @if (s.items.length === 0) {
          <gef-empty
            icon="target"
            [title]="staleAt() ? 'Nenhum orçamento na última sincronização (' + sync(staleAt()!) + ')' : 'Nenhum orçamento definido'"
            [hint]="
              staleAt()
                ? 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.'
                : 'Defina tetos mensais de gasto por categoria de despesa para acompanhar seu consumo em tempo real.'
            "
          >
            @if (expenseCategories().length > 0) {
              <button type="button" class="gef-btn-secondary" (click)="startCreate()">Definir primeiro orçamento</button>
            }
          </gef-empty>
        } @else {
          <!-- Resumo geral do orçamento no mês -->
          <div class="space-y-3" data-testid="budgets-summary-card">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-title-md font-semibold">Resumo de {{ monthLabel() }}</h2>
              <span
                data-testid="summary-status-badge"
                class="gef-badge"
                [class.border-gefinc-primary/40]="s.status === 'OK'"
                [class.text-gefinc-primary]="s.status === 'OK'"
                [class.border-gefinc-warning/40]="s.status === 'WARNING'"
                [class.text-gefinc-warning]="s.status === 'WARNING'"
                [class.border-gefinc-danger/40]="s.status === 'EXCEEDED'"
                [class.bg-gefinc-danger/10]="s.status === 'EXCEEDED'"
                [class.text-gefinc-danger]="s.status === 'EXCEEDED'"
              >
                <gef-icon [name]="statusIcon(s.status)" [size]="14" />
                {{ formatPct(s.usagePercent) }} · {{ statusLabel(s.status) }}
              </span>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div class="gef-kpi gef-card p-3">
                <p class="text-caption text-gefinc-muted">Total orçado</p>
                <p class="financial-value text-title-md font-extrabold" data-testid="summary-budgeted">{{ money(s.totalBudgeted) }}</p>
              </div>
              <div class="gef-kpi gef-card p-3">
                <p class="text-caption text-gefinc-muted">Gasto nas categorias orçadas</p>
                <p class="financial-value text-title-md font-extrabold text-gefinc-danger" data-testid="summary-spent">
                  {{ money(s.totalSpent) }}
                </p>
              </div>
              <div class="gef-kpi gef-card p-3">
                <p class="text-caption text-gefinc-muted">
                  {{ s.totalRemaining.startsWith('-') ? 'Excedido no mês' : 'Disponível para gastar' }}
                </p>
                <p
                  class="financial-value text-title-md font-extrabold"
                  data-testid="summary-remaining"
                  [class.text-gefinc-primary]="!s.totalRemaining.startsWith('-') && s.totalRemaining !== '0.00'"
                  [class.text-gefinc-danger]="s.totalRemaining.startsWith('-')"
                >
                  {{ money(s.totalRemaining.replace('-', '')) }}
                </p>
              </div>
            </div>

            <div
              class="h-2.5 w-full overflow-hidden rounded-full bg-gefinc-border/60"
              role="progressbar"
              [attr.aria-valuenow]="progressWidth(s.usagePercent)"
              aria-valuemin="0"
              aria-valuemax="100"
              [attr.aria-valuetext]="valueText(s.usagePercent, s.status)"
              aria-label="Consumo geral do orçamento"
            >
              <div
                class="h-full rounded-full transition-all"
                [style.width.%]="progressWidth(s.usagePercent)"
                [class.bg-gefinc-primary]="s.status === 'OK'"
                [class.bg-gefinc-warning]="s.status === 'WARNING'"
                [class.bg-gefinc-danger]="s.status === 'EXCEEDED'"
              ></div>
            </div>
          </div>

          <!-- Lista de categorias com orçamento -->
          @if (viewport.compact()) {
            <ul class="space-y-3" data-testid="budgets-list">
              @for (item of s.items; track item.categoryId) {
                <li class="gef-card space-y-3 p-4" [attr.data-budget-category]="item.categoryId">
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0 space-y-1.5">
                      <div class="flex items-center gap-2">
                        <span class="h-3.5 w-3.5 shrink-0 rounded-full" [style.background]="item.colorHex" aria-hidden="true"></span>
                        <span class="truncate text-body-base font-semibold">{{ item.categoryName }}</span>
                      </div>
                      <div class="flex flex-wrap items-center gap-2">
                        <ng-container *ngTemplateOutlet="statusTpl; context: { $implicit: item }" />
                        <ng-container *ngTemplateOutlet="scopeTpl; context: { $implicit: item }" />
                      </div>
                    </div>
                    <div class="shrink-0">
                      <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: item }" />
                    </div>
                  </div>

                  <p class="text-caption text-gefinc-muted">
                    <span class="financial-value font-semibold text-gefinc-text">{{ money(item.spentAmount) }}</span>
                    de
                    <span class="financial-value">{{ money(item.limitAmount) }}</span>
                    ·
                    @if (item.remainingAmount.startsWith('-')) {
                      <span class="font-semibold text-gefinc-danger">
                        excedido em {{ money(item.remainingAmount.replace('-', '')) }}
                      </span>
                    } @else {
                      <span>restam {{ money(item.remainingAmount) }}</span>
                    }
                  </p>

                  <ng-container *ngTemplateOutlet="barTpl; context: { $implicit: item }" />
                </li>
              }
            </ul>
          } @else {
            <div class="relative overflow-x-auto rounded-xl border border-gefinc-border" data-testid="budgets-list">
              <table class="w-full text-left text-body-base">
                <thead class="bg-gefinc-surface text-caption uppercase text-gefinc-muted">
                  <tr>
                    <th class="px-1.5 py-3 xl:px-2">Categoria</th>
                    <th class="px-1.5 py-3 xl:px-2">Aplicação</th>
                    <th class="px-1.5 py-3 xl:px-2 text-right">Gasto</th>
                    <th class="px-1.5 py-3 xl:px-2 text-right">Limite</th>
                    <th class="px-1.5 py-3 xl:px-2 text-right">Restante</th>
                    <th class="px-1.5 py-3 xl:px-2">Consumo</th>
                    <th class="px-1.5 py-3 xl:px-2 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  @for (item of s.items; track item.categoryId) {
                    <tr class="border-t border-gefinc-border" [attr.data-budget-category]="item.categoryId">
                      <td class="max-w-40 px-1.5 py-3 xl:px-2">
                        <span class="flex items-center gap-2">
                          <span class="h-3.5 w-3.5 shrink-0 rounded-full" [style.background]="item.colorHex" aria-hidden="true"></span>
                          <span class="truncate font-semibold">{{ item.categoryName }}</span>
                        </span>
                      </td>
                      <td class="px-1.5 py-3 xl:px-2"><ng-container *ngTemplateOutlet="scopeTpl; context: { $implicit: item }" /></td>
                      <td class="financial-value whitespace-nowrap px-1.5 py-3 xl:px-2 text-right font-semibold">{{ money(item.spentAmount) }}</td>
                      <td class="financial-value whitespace-nowrap px-1.5 py-3 xl:px-2 text-right">{{ money(item.limitAmount) }}</td>
                      <td class="px-1.5 py-3 xl:px-2 text-right">
                        @if (item.remainingAmount.startsWith('-')) {
                          <span class="font-semibold text-gefinc-danger">
                            excedido em <span class="financial-value whitespace-nowrap">{{ money(item.remainingAmount.replace('-', '')) }}</span>
                          </span>
                        } @else {
                          <span class="financial-value whitespace-nowrap">{{ money(item.remainingAmount) }}</span>
                        }
                      </td>
                      <td class="space-y-1.5 px-1.5 py-3 xl:px-2">
                        <ng-container *ngTemplateOutlet="statusTpl; context: { $implicit: item }" />
                        <ng-container *ngTemplateOutlet="barTpl; context: { $implicit: item }" />
                      </td>
                      <td class="px-1.5 py-2 xl:px-2">
                        <div class="flex justify-end">
                          <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: item }" />
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }

        @if (unbudgetedCategories().length > 0 && s.items.length > 0) {
          <div class="space-y-2" data-testid="unbudgeted-categories">
            <h2 class="text-title-md font-semibold">Categorias sem orçamento</h2>
            <div class="flex flex-wrap gap-2">
              @for (cat of unbudgetedCategories(); track cat.id) {
                <button
                  type="button"
                  class="gef-btn-sm gap-2"
                  (click)="startCreateFor(cat)"
                >
                  <span class="h-2.5 w-2.5 shrink-0 rounded-full" [style.background]="cat.colorHex" aria-hidden="true"></span>
                  <span>{{ cat.name }}</span>
                  <gef-icon name="plus" [size]="14" />
                </button>
              }
            </div>
          </div>
        }
      }
    </section>

    <ng-template #statusTpl let-item>
      <span
        class="gef-badge"
        [attr.data-status]="item.status"
        [class.border-gefinc-primary/40]="item.status === 'OK'"
        [class.text-gefinc-primary]="item.status === 'OK'"
        [class.border-gefinc-warning/40]="item.status === 'WARNING'"
        [class.text-gefinc-warning]="item.status === 'WARNING'"
        [class.border-gefinc-danger/40]="item.status === 'EXCEEDED'"
        [class.bg-gefinc-danger/10]="item.status === 'EXCEEDED'"
        [class.text-gefinc-danger]="item.status === 'EXCEEDED'"
      >
        <gef-icon [name]="statusIcon(item.status)" [size]="14" />
        {{ formatPct(item.usagePercent) }} · {{ statusLabel(item.status) }}
      </span>
    </ng-template>

    <ng-template #scopeTpl let-item>
      <span class="gef-badge border-gefinc-border text-gefinc-muted" [attr.data-scope]="item.scope">
        <gef-icon [name]="item.scope === 'MONTHLY' ? 'calendar' : 'target'" [size]="14" />
        {{ item.scope === 'MONTHLY' ? 'Ajuste deste mês' : 'Padrão mensal' }}
      </span>
    </ng-template>

    <ng-template #barTpl let-item>
      <div
        class="h-2 w-full overflow-hidden rounded-full bg-gefinc-border/60"
        role="progressbar"
        [attr.aria-valuenow]="progressWidth(item.usagePercent)"
        aria-valuemin="0"
        aria-valuemax="100"
        [attr.aria-valuetext]="valueText(item.usagePercent, item.status)"
        [attr.aria-label]="'Consumo de ' + item.categoryName"
      >
        <div
          class="h-full rounded-full transition-all"
          [style.width.%]="progressWidth(item.usagePercent)"
          [class.bg-gefinc-primary]="item.status === 'OK'"
          [class.bg-gefinc-warning]="item.status === 'WARNING'"
          [class.bg-gefinc-danger]="item.status === 'EXCEEDED'"
        ></div>
      </div>
    </ng-template>

    <ng-template #actionsTpl let-item>
      <gef-action-menu
        [label]="'Ações para orçamento de ' + item.categoryName"
        [heading]="item.categoryName"
        [items]="menuItemsFor(item)"
        (selected)="onMenuAction(item, $event)"
      />
    </ng-template>

    <gef-sheet
      [heading]="editingItem() ? 'Editar orçamento · ' + editingItem()!.categoryName : 'Definir orçamento'"
      [open]="formOpen()"
      [dismissible]="!busy()"
      (closed)="closeForm()"
    >
      @if (formOpen()) {
        <form [formGroup]="form" (ngSubmit)="save()" class="space-y-4" novalidate>
          @if (formError(); as text) {
            <p class="gef-alert-error" role="alert">{{ text }}</p>
          }

          @if (!editingItem()) {
            <div>
              <gef-select
                label="Categoria de despesa"
                placeholder="Selecione…"
                formControlName="categoryId"
                [options]="categoryOptions()"
                [invalid]="categoryInvalid()"
                [describedBy]="categoryInvalid() ? 'budget-category-error' : ''"
              />
              @if (categoryInvalid()) {
                <p class="gef-field-error" id="budget-category-error">Escolha uma categoria de despesa.</p>
              }
            </div>
          }

          <div>
            <gef-money-input
              label="Limite mensal"
              size="hero"
              tone="expense"
              formControlName="limitAmount"
            />
            @if (form.controls.limitAmount.touched && form.controls.limitAmount.invalid) {
              <p class="gef-field-error" role="alert">Informe um valor maior que zero.</p>
            }
          </div>

          <div>
            <fieldset>
              <legend class="gef-label">Aplicação</legend>
              <div class="flex flex-col gap-2 sm:flex-row">
                <label class="gef-segment flex-col gap-0.5 text-center" data-testid="scope-default">
                  <input type="radio" formControlName="scope" value="DEFAULT" />
                  <span class="text-body-base font-semibold">Padrão mensal</span>
                  <span class="text-caption font-normal">Vale para todos os meses</span>
                </label>
                <label class="gef-segment flex-col gap-0.5 text-center" data-testid="scope-monthly">
                  <input type="radio" formControlName="scope" value="MONTHLY" />
                  <span class="text-body-base font-semibold">Apenas {{ monthLabel() }}</span>
                  <span class="text-caption font-normal">Sobrescreve só este mês</span>
                </label>
              </div>
            </fieldset>
          <div role="status">
            @if (replaceWarning(); as warning) {
              <p class="mt-1 text-caption text-gefinc-warning" data-testid="budget-replace-warning">{{ warning }}</p>
            }
          </div>
          </div>

          <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" class="gef-btn-secondary w-full sm:w-auto" [disabled]="busy()" (click)="closeForm()">Cancelar</button>
            <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="busy()">
              {{ busy() ? 'Salvando…' : 'Salvar' }}
            </button>
          </div>
        </form>
      }
    </gef-sheet>

    <gef-confirm-dialog
      [open]="!!deleting()"
      [heading]="deleting()?.scope === 'MONTHLY' ? 'Remover ajuste do mês' : 'Remover orçamento'"
      confirmLabel="Remover"
      busyLabel="Removendo…"
      [busy]="deleteBusy()"
      [error]="deleteError()"
      (confirmed)="confirmDelete()"
      (cancelled)="closeDelete()"
    >
      @if (deleting(); as pending) {
        @if (pending.scope === 'MONTHLY') {
          <p>
            O ajuste de {{ monthLabel() }} para "{{ pending.item.categoryName }}" será removido.
            @if (pending.item.hasDefault && pending.item.defaultLimitAmount) {
              A categoria voltará a usar o padrão mensal de {{ money(pending.item.defaultLimitAmount) }}.
            }
          </p>
        } @else {
          <p>O orçamento mensal padrão da categoria "{{ pending.item.categoryName }}" será removido.</p>
        }
      }
    </gef-confirm-dialog>
  `,
})
export class BudgetsPage {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(BudgetsApi);
  private readonly reference = inject(ReferenceData);
  private readonly notices = inject(NoticeService);
  private readonly freshness = inject(DATA_FRESHNESS);
  protected readonly viewport = inject(Viewport);
  /** Só a resposta da carga mais recente vale (troca rápida de mês). */
  private loadSeq = 0;

  protected readonly month = signal(currentMonth());
  protected readonly monthLabel = computed(() => monthLabelBR(this.month()));
  protected readonly summary = signal<BudgetsSummary | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly loadOffline = signal(false);
  protected readonly staleAt = signal<Date | null>(null);
  protected readonly message = signal<string | null>(null);

  protected readonly expenseCategories = computed(() =>
    this.reference.categories().filter((c) => c.type === 'EXPENSE'),
  );

  protected readonly unbudgetedCategories = computed(() => {
    const budgetedIds = new Set((this.summary()?.items ?? []).map((i) => i.categoryId));
    return this.expenseCategories().filter((c) => !budgetedIds.has(c.id));
  });

  protected readonly categoryOptions = computed<SelectOption[]>(() =>
    this.expenseCategories().map((c) => ({ value: c.id, label: c.name })),
  );

  protected readonly formOpen = signal(false);
  protected readonly editingItem = signal<CategoryBudgetItem | null>(null);
  protected readonly busy = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly deleting = signal<{ item: CategoryBudgetItem; scope: BudgetScope } | null>(null);
  protected readonly deleteBusy = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  protected readonly form = this.fb.nonNullable.group({
    categoryId: [0, [Validators.min(1)]],
    limitAmount: ['', [Validators.required, positiveAmount]],
    scope: ['DEFAULT' as BudgetScope],
  });

  constructor() {
    this.reference.refresh();
    effect(() => {
      this.month();
      untracked(() => {
        // Os itens do mês anterior não podem ficar na tela (nem editáveis) sob o rótulo do novo mês.
        this.summary.set(null);
        // Sem o resumo não há como avisar o que o salvamento substitui, e o painel era do outro mês.
        this.formOpen.set(false);
        this.editingItem.set(null);
        this.load();
      });
    });
    effect(() => {
      if (this.notices.dataChangedCount() > 0) {
        untracked(() => this.load());
      }
    });
  }

  protected load(): void {
    this.loading.set(this.summary() === null);
    this.loadError.set(null);
    this.loadOffline.set(false);
    const seq = ++this.loadSeq;
    this.api.get(this.month()).subscribe({
      next: (summary) => {
        if (seq !== this.loadSeq) {
          return;
        }
        this.summary.set(summary);
        this.staleAt.set(this.freshness());
        this.loading.set(false);
      },
      error: (e: unknown) => {
        if (seq !== this.loadSeq) {
          return;
        }
        const problem = toProblem(e);
        this.loadError.set(messageFor(problem));
        this.loadOffline.set(isOfflineProblem(problem));
        this.loading.set(false);
      },
    });
  }

  protected menuItemsFor(item: CategoryBudgetItem): readonly ActionMenuItem[] {
    const items: ActionMenuItem[] = [{ id: 'edit', label: 'Editar', icon: 'edit' }];
    if (item.scope === 'MONTHLY') {
      items.push({ id: 'delete-monthly', label: 'Remover ajuste deste mês', icon: 'trash', tone: 'danger' });
    } else {
      items.push({ id: 'delete-default', label: 'Remover orçamento', icon: 'trash', tone: 'danger' });
    }
    return items;
  }

  protected onMenuAction(item: CategoryBudgetItem, actionId: string): void {
    if (actionId === 'edit') {
      this.startEdit(item);
    } else if (actionId === 'delete-monthly') {
      this.deleting.set({ item, scope: 'MONTHLY' });
      this.deleteError.set(null);
    } else if (actionId === 'delete-default') {
      this.deleting.set({ item, scope: 'DEFAULT' });
      this.deleteError.set(null);
    }
  }

  protected startCreate(): void {
    // Sem o resumo em dia não dá para saber o que já tem orçamento: salvar sobrescreveria sem aviso.
    if (!this.summary() || this.loadError()) {
      return;
    }
    // Com tudo orçado nada vem escolhido: salvar substitui um limite, e isso precisa ser uma decisão.
    const firstUnbudgeted = this.unbudgetedCategories()[0];
    this.editingItem.set(null);
    this.formError.set(null);
    this.form.reset({
      categoryId: firstUnbudgeted?.id ?? 0,
      limitAmount: '',
      scope: 'DEFAULT',
    });
    this.formOpen.set(true);
  }

  protected startCreateFor(category: Category): void {
    this.editingItem.set(null);
    this.formError.set(null);
    this.form.reset({
      categoryId: category.id,
      limitAmount: '',
      scope: 'DEFAULT',
    });
    this.formOpen.set(true);
  }

  protected startEdit(item: CategoryBudgetItem): void {
    this.editingItem.set(item);
    this.formError.set(null);
    this.form.reset({
      categoryId: item.categoryId,
      limitAmount: item.limitAmount,
      scope: item.scope,
    });
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    if (this.busy()) {
      return;
    }
    this.formOpen.set(false);
    this.editingItem.set(null);
  }

  protected save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { categoryId, limitAmount, scope } = this.form.getRawValue();
    this.busy.set(true);
    this.formError.set(null);
    const referenceMonth = scope === 'MONTHLY' ? this.month() : null;
    this.api.upsert(categoryId, { limitAmount, referenceMonth }, this.month()).subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.formOpen.set(false);
        this.editingItem.set(null);
        this.notices.toast(this.savedMessage(scope, saved));
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.formError.set(messageFor(toProblem(e)));
      },
    });
  }

  private savedMessage(scope: BudgetScope, saved: CategoryBudgetItem): string {
    if (scope === 'MONTHLY') {
      return 'Ajuste mensal salvo.';
    }
    // O mês exibido continua com o ajuste pontual: o padrão novo não muda o que está na tela.
    return saved.scope === 'MONTHLY'
      ? 'Padrão mensal salvo. O ajuste deste mês continua valendo.'
      : 'Orçamento salvo.';
  }

  protected categoryInvalid(): boolean {
    const control = this.form.controls.categoryId;
    return control.touched && control.value === 0;
  }

  /** O que o salvamento vai substituir depende da categoria e do escopo escolhidos. */
  protected replaceWarning(): string | null {
    const summary = this.summary();
    if (!summary) {
      return null;
    }
    const { categoryId, scope } = this.form.getRawValue();
    const item = summary.items.find((i) => i.categoryId === categoryId);
    if (!item) {
      return categoryId === 0 && this.unbudgetedCategories().length === 0 && summary.items.length > 0
        ? 'Todas as categorias já têm orçamento: salvar substitui o limite da categoria escolhida.'
        : null;
    }
    // Editar o próprio limite, sem trocar o escopo, é o que o usuário pediu: não há o que avisar.
    if (this.editingItem() && scope === item.scope) {
      return null;
    }
    const month = this.monthLabel();
    if (scope === 'MONTHLY') {
      if (item.scope === 'MONTHLY') {
        return `Esta categoria já tem um ajuste em ${month}: salvar substitui o limite desse mês.`;
      }
      return this.editingItem()
        ? null
        : `Esta categoria já tem orçamento: salvar substitui o limite apenas em ${month}.`;
    }
    const keeps = item.scope === 'MONTHLY' ? ` O ajuste de ${month} continua valendo.` : '';
    if (item.hasDefault && item.defaultLimitAmount) {
      return `Salvar substitui o padrão mensal atual de ${this.money(item.defaultLimitAmount)}, que vale para todos os meses.${keeps}`;
    }
    return `Esta categoria ainda não tem padrão mensal: o novo valor passa a valer para os meses sem ajuste.${keeps}`;
  }

  protected closeDelete(): void {
    if (this.deleteBusy()) {
      return;
    }
    this.deleting.set(null);
    this.deleteError.set(null);
  }

  protected confirmDelete(): void {
    const pending = this.deleting();
    if (!pending) {
      return;
    }
    this.deleteBusy.set(true);
    this.deleteError.set(null);
    const monthParam = pending.scope === 'MONTHLY' ? this.month() : undefined;
    this.api.remove(pending.item.categoryId, monthParam).subscribe({
      next: () => {
        this.deleteBusy.set(false);
        this.deleting.set(null);
        this.notices.toast(pending.scope === 'MONTHLY' ? 'Ajuste mensal removido.' : 'Orçamento removido.');
        this.load();
      },
      error: (e: unknown) => {
        this.deleteBusy.set(false);
        this.deleteError.set(messageFor(toProblem(e)));
      },
    });
  }

  protected money(value: string): string {
    return formatBRL(value);
  }

  protected sync(at: Date): string {
    return formatSyncedAt(at);
  }

  protected statusLabel(status: CategoryBudgetItem['status']): string {
    return budgetStatusLabel(status);
  }

  protected statusIcon(status: CategoryBudgetItem['status']): string {
    return status === 'OK' ? 'check' : 'alert';
  }

  /** Percentual real (inclusive acima de 100%) e situação, para leitores de tela. */
  protected valueText(pct: number, status: CategoryBudgetItem['status']): string {
    return `${formatUsagePercent(pct)} · ${budgetStatusLabel(status)}`;
  }

  protected progressWidth(pct: number): number {
    return budgetProgressWidth(pct);
  }

  protected formatPct(pct: number): string {
    return formatUsagePercent(pct);
  }
}
