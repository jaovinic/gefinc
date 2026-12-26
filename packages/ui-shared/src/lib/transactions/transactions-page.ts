import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { type Observable, type Subscription, TimeoutError, timeout } from 'rxjs';
import type {
  CategoryType,
  GroupImpact,
  TagSummary,
  Transaction,
  TransactionGroupInput,
  TransactionStatus,
} from '@gefinc/core-models';
import { DATA_FRESHNESS, HolderViewService, NoticeService, ReferenceData, TRANSACTIONS_PAGE_SIZE, TagsApi, TransactionsApi, formatSyncedAt, isOfflineProblem, messageFor, toProblem } from '../api';
import { ActionMenu, type ActionMenuItem } from '../action-menu/action-menu';
import { HolderSwitch } from '../holder-switch/holder-switch';
import { AccountBadge, type AccountLike } from '../accounts/account-badge';
import { AccountPicker } from '../accounts/account-picker';
import { transferableAccounts } from '../accounts/account-rules';
import { ExportButton } from '../export/export-button';
import type { ExportContext } from '../export/export-sheet';
import { Icon } from '../icons/icon';
import { DateField } from '../date-field/date-field';
import { focusIfLost } from '../layout/focus';
import { ConfirmDialog } from '../layout/confirm-dialog';
import { Sheet } from '../layout/sheet';
import { MoneyInput } from '../money-input/money-input';
import { MonthPicker } from '../month-picker/month-picker';
import { Select, type SelectOption } from '../select/select';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { TagChip } from '../tags/tag-chip';
import { TagPicker } from '../tags/tag-picker';
import { TagsManager } from '../tags/tags-manager';
import { Viewport } from '../viewport/viewport';
import { currentMonth, formatBRL, isoToBR, todayIso } from '@gefinc/utils';
import { AnticipatePanel } from './anticipate-panel';
import { GroupForm } from './group-form';
import { TransactionPrefillService } from './transaction-prefill.service';
import { incomeDateHint } from './income-hint';
import { OFFLINE_WRITES, PENDING_CHANGE, PENDING_MARKER } from './pending-marker';
import { SplitBadge } from './split-badge';
import { SplitEditor, type SplitDraftRow, createDefaultSplitRows, validateSplitRows } from './split-editor';

type Panel =
  | { kind: 'pay'; tx: Transaction }
  | { kind: 'edit'; tx: Transaction }
  | { kind: 'amount'; tx: Transaction }
  | { kind: 'anticipate'; tx: Transaction };

/**
 * Ações destrutivas que pedem confirmação num diálogo modal (nos dois formatos de tela). `impact` é nulo quando
 * não deu para consultá-lo: `offline` (sem conexão: a exclusão fica guardada para ser enviada depois) ou `slow`
 * (rede conectada que não respondeu a tempo: a exclusão é enviada agora e, se a rede falhar, guardada).
 */
type Confirming =
  | { kind: 'delete'; tx: Transaction; impact: GroupImpact | null; unavailable?: 'offline' | 'slow' }
  | { kind: 'end'; tx: Transaction };

const PAGE_SIZE = TRANSACTIONS_PAGE_SIZE;
const SEARCH_DEBOUNCE_MS = 300;
const MAX_DESCRIPTION_LENGTH = 120;
const SKIPPED_SPLITS_TOAST_MS = 12_000;

function keptSplitsNote(count: number): string {
  return count === 1
    ? '1 lançamento dividido manteve a divisão e a categoria atual.'
    : `${count} lançamentos divididos mantiveram a divisão e a categoria atual.`;
}

/** Quanto esperar o impacto da exclusão no app móvel antes de seguir sem ele (rede "conectada" que não responde). */
export const IMPACT_WAIT_MS = 3_000;

/** Tabela analítica de lançamentos por mês de vencimento, com filtros e ações (FR-018 a FR-027). */
@Component({
  selector: 'gef-transactions-page',
  imports: [AccountBadge, AccountPicker, ActionMenu, AnticipatePanel, ConfirmDialog, DateField, ExportButton, FormsModule, HolderSwitch, Icon, NgTemplateOutlet, EmptyView, ErrorView, GroupForm, LoadingView, MoneyInput, MonthPicker, Select, Sheet, SplitBadge, SplitEditor, TagChip, TagPicker, TagsManager],
  template: `
    <section class="space-y-4">
      <header class="flex flex-col gap-3 md:grid md:grid-cols-[auto_1fr] md:items-center md:gap-x-4 md:gap-y-3">
        <h1 #title class="text-title-lg font-bold" tabindex="-1">Lançamentos</h1>

        @if (!periodActive() || holderView.hasMultipleHolders()) {
          <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center md:order-3 md:col-span-2">
            @if (!periodActive()) {
              <gef-month-picker [(value)]="month" />
            }
            <gef-holder-switch />
          </div>
        }

        <div class="flex flex-col gap-2 md:order-2 md:flex-row md:items-center md:justify-end">
          <div class="flex flex-wrap items-center gap-2">
            @if (viewport.compact()) {
              <button
                type="button"
                class="gef-btn-secondary flex flex-auto items-center justify-center gap-1.5 whitespace-nowrap px-3 md:flex-none md:gap-2 md:px-4"
                (click)="filtersOpen.set(true)"
              >
                <gef-icon name="filter" [size]="18" />Filtros@if (activeFilters() > 0) {
                  ({{ activeFilters() }})
                }
              </button>
            }
            <button
              type="button"
              class="gef-btn-secondary flex flex-auto items-center justify-center gap-1.5 whitespace-nowrap px-3 md:flex-none md:gap-2 md:px-4"
              (click)="tagsOpen.set(true)"
            >
              <gef-icon name="tag" [size]="18" />Tags
            </button>
            <gef-export-button class="flex-auto md:flex-none" [context]="exportContext()" />
          </div>
          <button
            type="button"
            class="gef-btn-primary flex w-full items-center justify-center gap-2 whitespace-nowrap md:w-auto"
            (click)="formOpen.set(true)"
          >
            <gef-icon name="plus" [size]="18" />Novo lançamento
          </button>
        </div>
      </header>

      <gef-sheet heading="Gerenciar tags" [open]="tagsOpen()" (closed)="tagsOpen.set(false)">
        @if (tagsOpen()) {
          <gef-tags-manager (changed)="load()" />
        }
      </gef-sheet>

      @if (viewport.compact()) {
        <gef-sheet heading="Novo lançamento" [open]="formOpen()" (closed)="closeForm()">
          @if (formOpen()) {
            <gef-group-form [initial]="formInitial()" (saved)="onCreated()" (cancelled)="closeForm()" />
          }
        </gef-sheet>
        <gef-sheet heading="Filtros" [open]="filtersOpen()" (closed)="filtersOpen.set(false)">
          @if (filtersOpen()) {
            <ng-container *ngTemplateOutlet="filtersTpl" />
            <button type="button" class="gef-btn-primary mt-4" (click)="filtersOpen.set(false)">Aplicar</button>
          }
        </gef-sheet>
      } @else {
        @if (formOpen()) {
          <gef-group-form [initial]="formInitial()" (saved)="onCreated()" (cancelled)="closeForm()" />
        }
        <ng-container *ngTemplateOutlet="filtersTpl" />
      }

      <div class="relative">
        <gef-icon class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gefinc-muted" name="search" [size]="18" />
        <input
          type="search"
          class="gef-input pl-10"
          [class.pr-11]="searchInput().length > 0"
          maxlength="120"
          aria-label="Pesquisar por descrição ou observação"
          placeholder="Pesquisar por descrição ou observação…"
          [ngModel]="searchInput()"
          (ngModelChange)="onSearchInput($event)"
        />
        @if (searchInput().length > 0) {
          <button
            type="button"
            class="gef-icon-btn absolute right-0 top-1/2 -translate-y-1/2"
            aria-label="Limpar busca"
            (click)="clearSearch()"
          >
            <gef-icon name="close" [size]="16" />
          </button>
        }
      </div>

      <ng-template #filtersTpl>
        <div class="space-y-3">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <gef-select ariaLabel="Natureza" [options]="kindOptions" [ngModel]="kind()" (ngModelChange)="kind.set($event)" />
            <gef-select ariaLabel="Status" [options]="statusOptions()" [ngModel]="status()" (ngModelChange)="status.set($event)" />
            <gef-select ariaLabel="Conta" [options]="accountOptions()" [ngModel]="accountId()" (ngModelChange)="accountId.set(+$event)" />
            <gef-select ariaLabel="Categoria" [options]="categoryOptions()" [ngModel]="categoryId()" (ngModelChange)="categoryId.set(+$event)" />
          </div>
          <div
            class="grid grid-cols-1 items-end gap-3"
            [class]="periodActive() ? 'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]' : 'sm:grid-cols-2'"
            role="group"
            aria-label="Período de vencimento"
          >
            <gef-date-field inputId="dateFrom" label="De" [ngModel]="dateFrom()" (ngModelChange)="dateFrom.set($event)" />
            <gef-date-field inputId="dateTo" label="Até" [ngModel]="dateTo()" (ngModelChange)="dateTo.set($event)" />
            @if (periodActive()) {
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="clearPeriod()">Limpar período</button>
            }
          </div>
          @if (periodActive() && !periodError()) {
            <p class="text-caption text-gefinc-muted">Com um período escolhido, o mês acima não é usado.</p>
          }
          @if (reference.tags().length > 0 || selectedTagIds().length > 0) {
            <gef-tag-picker
              label="Filtrar por tags"
              placeholder="Selecione tags para filtrar…"
              [allowCreate]="false"
              [ngModel]="selectedTagIds()"
              (ngModelChange)="selectedTagIds.set($event)"
            />
          }
        </div>
      </ng-template>

      @if (selectedTagIds().length > 0 && tagSummary(); as summary) {
        <section class="gef-card p-4" aria-label="Resumo consolidado das tags selecionadas" data-testid="tag-summary-card">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-body-base font-semibold">Resumo das tags selecionadas</h2>
            <span class="text-caption text-gefinc-muted">{{ summary.transactionCount }} lançamento(s)</span>
          </div>
          <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <p class="text-caption text-gefinc-muted">Entradas</p>
              <p class="financial-value text-title-sm font-bold text-gefinc-primary">{{ money(summary.incomeTotal) }}</p>
            </div>
            <div>
              <p class="text-caption text-gefinc-muted">Saídas</p>
              <p class="financial-value text-title-sm font-bold text-gefinc-danger">{{ money(summary.expenseTotal) }}</p>
            </div>
            <div>
              <p class="text-caption text-gefinc-muted">Saldo</p>
              <p class="financial-value text-title-sm font-bold">{{ money(summary.balance) }}</p>
            </div>
          </div>
        </section>
      }

      @if (message(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      }

      <ng-template #panelErrorTpl>
        @if (panelError(); as text) {
          <p id="panel-error" class="gef-field-error" role="alert">{{ text }}</p>
        }
      </ng-template>

      <ng-template #panelTpl let-p>
        @switch (p.kind) {
          @case ('pay') {
            @if (isIncome(p.tx) && isFuture(p.tx)) {
              <p>Antecipar o recebimento de <strong>{{ p.tx.description }}</strong>? O valor entra na conta agora e a receita deixa de ficar a receber até {{ br(p.tx.dueDate) }}.</p>
            } @else {
              <p>Registrar o {{ isIncome(p.tx) ? 'recebimento' : 'pagamento' }} de <strong>{{ p.tx.description }}</strong>?</p>
            }
            <div>
              <gef-date-field
                inputId="paymentDate"
                [label]="'Data do ' + (isIncome(p.tx) ? 'recebimento' : 'pagamento')"
                [describedBy]="panelError() ? 'panel-error' : null"
                [ngModel]="paymentDate"
                (ngModelChange)="paymentDate = $event; panelError.set(null)"
              />
            </div>
            @if (isStoreCredit(p.tx)) {
              <div data-field="paidFromAccountId">
                <gef-account-picker
                  label="Pagar com a conta"
                  placeholder="Escolha a conta…"
                  [accounts]="payerAccounts()"
                  emptyMessage="Cadastre uma conta bancária ou de dinheiro ativa para registrar o pagamento."
                  [ngModel]="paidFromAccountId()"
                  (ngModelChange)="paidFromAccountId.set($event); panelError.set(null)"
                />
              </div>
            }
            <ng-container *ngTemplateOutlet="panelErrorTpl" />
            <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="panel.set(null)">Cancelar</button>
              <button type="button" class="gef-btn-primary sm:w-auto" (click)="confirmPay(p.tx)">Confirmar</button>
            </div>
          }
          @case ('edit') {
            <p>Editar <strong>{{ p.tx.description }}</strong></p>
            <div>
              <label class="gef-label" for="editDescription">Descrição</label>
              <input
                id="editDescription"
                type="text"
                maxlength="120"
                class="gef-input"
                [attr.aria-describedby]="panelError() ? 'panel-error' : null"
                [ngModel]="editDescription"
                (ngModelChange)="editDescription = $event; panelError.set(null)"
              />
              @if (p.tx.recurrenceType !== 'VARIABLE') {
                <p class="mt-1 text-caption text-gefinc-muted">A descrição é atualizada em todas as ocorrências deste lançamento.</p>
              }
            </div>
            @if (canEditFinancial(p.tx)) {
              <div class="grid gap-3 sm:grid-cols-2">
                <gef-money-input label="Valor" [ngModel]="editAmount()" (ngModelChange)="editAmount.set($event)" />
                @if (!isCard(p.tx)) {
                  <div>
                    <gef-date-field
                      inputId="editDue"
                      [label]="isIncome(p.tx) ? 'Data do recebimento' : 'Vencimento'"
                      [describedBy]="panelError() ? 'panel-error' : null"
                      [ngModel]="editDueDate"
                      (ngModelChange)="editDueDate = $event; panelError.set(null)"
                    />
                    @if (isIncome(p.tx) && editDueDate) {
                      <p class="mt-1 text-caption text-gefinc-muted" aria-live="polite">{{ incomeHint(editDueDate) }}</p>
                    }
                  </div>
                }
              </div>
            }
            @if (p.tx.recurrenceType !== 'FIXED') {
              <label class="gef-switch-row">
                <input
                  id="editSplitEnabled"
                  type="checkbox"
                  role="switch"
                  class="gef-switch"
                  data-testid="edit-split-toggle"
                  [checked]="editSplitEnabled()"
                  (change)="onEditSplitToggle(p.tx, $event)"
                />
                <span>Dividir entre categorias</span>
              </label>
            }
            @if (editSplitEnabled()) {
              <gef-split-editor
                [totalAmount]="canEditFinancial(p.tx) ? editAmount() : p.tx.amount"
                [categories]="editSplitCategories()"
                [value]="editSplitRows()"
                (valueChange)="editSplitRows.set($event); panelError.set(null)"
              />
            } @else {
              <div data-testid="edit-category">
                <gef-select
                  label="Categoria"
                  [options]="editCategoryOptions()"
                  [ngModel]="editCategory()"
                  (ngModelChange)="editCategory.set($event); panelError.set(null)"
                />
              </div>
            }
            <div>
              <gef-tag-picker
                label="Tags"
                [ngModel]="editTagIds()"
                (ngModelChange)="editTagIds.set($event); panelError.set(null)"
              />
            </div>
            <div>
              <label class="gef-label" for="editNotes">Observações</label>
              <textarea
                id="editNotes"
                class="gef-input min-h-[4.5rem] resize-y"
                maxlength="500"
                rows="2"
                placeholder="Detalhes livres sobre este lançamento…"
                [ngModel]="editNotes"
                (ngModelChange)="editNotes = $event; panelError.set(null)"
              ></textarea>
            </div>
            @if (amountOnlyThis(p.tx)) {
              <p class="text-caption text-gefinc-muted" aria-live="polite">O novo valor vale só para esta {{ p.tx.recurrenceType === 'INSTALLMENT' ? 'parcela' : 'ocorrência' }}.</p>
            }
            @if (asksScope(p.tx)) {
              <fieldset>
                <legend class="gef-label">{{ scopeLegend(p.tx) }}</legend>
                <div class="flex flex-col gap-2 sm:flex-row">
                  <label class="gef-segment">
                    <input type="radio" name="editScope" value="SINGLE" [checked]="editScope() === 'SINGLE'" (change)="editScope.set('SINGLE')" />
                    <span>{{ p.tx.recurrenceType === 'INSTALLMENT' ? 'Só esta parcela' : 'Só esta ocorrência' }}</span>
                  </label>
                  <label class="gef-segment">
                    <input type="radio" name="editScope" value="NEXT" [checked]="editScope() === 'NEXT'" (change)="editScope.set('NEXT')" />
                    <span>Esta e as próximas</span>
                  </label>
                </div>
                @if (editScope() === 'NEXT') {
                  <p class="mt-1 text-caption text-gefinc-warning" aria-live="polite">{{ nextWarning(p.tx) }}</p>
                }
              </fieldset>
            }
            <ng-container *ngTemplateOutlet="panelErrorTpl" />
            <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="panel.set(null)">Cancelar</button>
              <button type="button" class="gef-btn-primary sm:w-auto" (click)="confirmEdit(p.tx)">Salvar</button>
            </div>
          }
          @case ('amount') {
            <p>
              Novo valor de <strong>{{ p.tx.description }}</strong> a partir da ocorrência de
              {{ dueDateLabel(p.tx) }} (as anteriores e as já pagas não mudam):
            </p>
            <gef-money-input label="Novo valor" [ngModel]="editAmount()" (ngModelChange)="editAmount.set($event)" />
            <ng-container *ngTemplateOutlet="panelErrorTpl" />
            <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="panel.set(null)">Cancelar</button>
              <button type="button" class="gef-btn-primary sm:w-auto" (click)="confirmAmount(p.tx)">Aplicar</button>
            </div>
          }
          @case ('anticipate') {
            <gef-anticipate-panel
              [tx]="p.tx"
              [accountType]="isCard(p.tx) ? 'CREDIT_CARD' : 'STORE_CREDIT'"
              (anticipated)="onAnticipated(p.tx)"
              (cancelled)="panel.set(null)"
            />
          }
        }
      </ng-template>
      <!-- O sheet fica sempre na tela: só assim ele devolve o foco a quem o abriu quando fecha. -->
      <gef-sheet heading="Ação no lançamento" [open]="panel() !== null" [initialFocus]="panelFocus()" (closed)="panel.set(null)">
        @if (panel(); as p) {
          <div class="space-y-3"><ng-container *ngTemplateOutlet="panelTpl; context: { $implicit: p }" /></div>
        }
      </gef-sheet>
      <gef-confirm-dialog
        [open]="!!confirming()"
        [heading]="confirming()?.kind === 'end' ? 'Encerrar lançamento' : 'Excluir lançamento'"
        [confirmLabel]="confirmLabel()"
        [busyLabel]="confirming()?.kind === 'end' ? 'Encerrando…' : 'Excluindo…'"
        [busy]="acting()"
        [error]="confirmError()"
        (confirmed)="confirmAction()"
        (cancelled)="closeConfirm()"
      >
        @if (confirming(); as c) {
          @if (c.kind === 'end') {
            <p>
              Encerrar <strong>{{ c.tx.description }}</strong> em {{ endMonthLabel(c.tx) }}? As ocorrências pendentes depois deste mês serão removidas; as já pagas e as anteriores
              permanecem.
              @if (repeatsInMonth(c.tx)) {
                As ocorrências até o fim do mês são mantidas.
              }
            </p>
          } @else if (settlesByDate(c.tx) && c.tx.recurrenceType === 'VARIABLE') {
            <p>
              Excluir <strong>{{ c.tx.description }}</strong>?
              @if (c.tx.status === 'PAID') {
                O valor de <span class="financial-value">{{ money(c.tx.amount) }}</span> sai do saldo da conta.
              } @else {
                A receita ainda não entrou no saldo e será removida.
              }
            </p>
          } @else if (c.impact) {
            <p>
              Excluir <strong>{{ c.tx.description }}</strong>? Serão removidos {{ c.impact.pendingCount }} lançamento(s) pendente(s); {{ c.impact.paidCount }} já
              {{ isIncome(c.tx) ? 'recebido(s)' : 'pago(s)' }} serão preservados.
            </p>
          } @else {
            <p>
              Excluir <strong>{{ c.tx.description }}</strong>? Os lançamentos pendentes serão removidos; os já {{ isIncome(c.tx) ? 'recebidos' : 'pagos' }} serão preservados.
            </p>
          }
          @if (c.kind === 'delete' && !c.impact) {
            <p class="mt-2 text-caption text-gefinc-warning" data-testid="delete-offline-note">
              @if (c.unavailable === 'slow') {
                A conexão está lenta e não deu para calcular quantos lançamentos serão removidos. A exclusão será enviada agora; se a conexão falhar, será
                aplicada quando ela voltar.
              } @else {
                Sem conexão: não dá para calcular quantos lançamentos serão removidos. A exclusão será aplicada quando a conexão voltar.
              }
            </p>
          }
        }
      </gef-confirm-dialog>

      @if (loading()) {
        <gef-loading variant="list" message="Carregando lançamentos…" />
      } @else if (loadError()) {
        <gef-error [message]="loadError()!" [variant]="loadOffline() ? 'offline' : 'error'" (retry)="load()" />
      } @else if (periodError(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      } @else if (items().length === 0) {
        <gef-empty icon="list" [title]="emptyTitle()" [hint]="emptyHint()">
          @if (searchQuery()) {
            <button type="button" class="gef-btn-secondary" (click)="clearSearch()">Limpar busca</button>
          } @else {
            <button type="button" class="gef-btn-secondary" (click)="formOpen.set(true)">Novo lançamento</button>
          }
        </gef-empty>
      } @else if (viewport.compact()) {
        <ul class="space-y-3">
          @for (tx of items(); track tx.id) {
            <li data-testid="transaction-card" class="gef-card p-4">
              <div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div class="min-w-[9rem] flex-1 break-words">
                  <p class="font-semibold">{{ tx.description }}</p>
                  <p class="text-caption text-gefinc-muted">
                    {{ br(tx.dueDate) }}
                    @if (installmentLabel(tx) !== '—') {
                      · {{ installmentLabel(tx) }}
                    }
                  </p>
                  @if (tx.splits && tx.splits.length > 0) {
                    <gef-split-badge [splits]="tx.splits" />
                  } @else {
                    <p class="mt-1 flex items-center gap-2 text-caption text-gefinc-muted">
                      <span class="h-3 w-3 shrink-0 rounded-full" [style.background]="reference.category(tx.categoryId)?.colorHex" aria-hidden="true"></span>
                      {{ reference.category(tx.categoryId)?.name }}
                    </p>
                  }
                  @if (tx.notes) {
                    <p class="mt-1 text-caption text-gefinc-muted line-clamp-2" data-testid="tx-notes">{{ tx.notes }}</p>
                  }
                  @if (tx.tags && tx.tags.length > 0) {
                    <div class="mt-1.5 flex flex-wrap gap-1" data-testid="tx-tags">
                      @for (tag of tx.tags; track tag.id) {
                        <gef-tag-chip [tag]="tag" />
                      }
                    </div>
                  }
                </div>
                <div class="shrink-0 text-right">
                  <p class="financial-value flex items-center justify-end gap-1 font-bold" [class.text-gefinc-primary]="isIncome(tx)" [class.text-gefinc-danger]="!isIncome(tx)" [attr.data-kind]="isIncome(tx) ? 'income' : 'expense'">
                    <gef-icon [name]="isIncome(tx) ? 'arrow-up' : 'arrow-down'" [size]="14" />{{ signed(tx) }}
                  </p>
                  <span class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-bold uppercase" [class]="badge(tx).css"><gef-icon [name]="badge(tx).icon" [size]="12" />{{ badge(tx).label }}</span>
                </div>
              </div>
              <div class="mt-2 flex items-center justify-between gap-3 border-t border-gefinc-border pt-2">
                <div class="min-w-0 flex-1">
                  <gef-account-badge [account]="accountOf(tx)" [showHolder]="false" />
                  @if (tx.status === 'PAID' && tx.paidFromAccountId) {
                    <p class="mt-1 text-caption text-gefinc-muted" data-testid="paid-from">Pago via {{ reference.accountName(tx.paidFromAccountId) }}</p>
                  }
                  @if (isLocal(tx)) {
                    <p class="mt-1 text-caption text-gefinc-warning">Pendente de envio</p>
                  } @else if (hasPendingChange(tx)) {
                    <span class="mt-1 block"><ng-container *ngTemplateOutlet="pendingChangeTpl" /></span>
                  }
                </div>
                @if (!isLocal(tx)) {
                  <div class="shrink-0">
                    <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: tx }" />
                  </div>
                }
              </div>
            </li>
          }
        </ul>
        <ng-container *ngTemplateOutlet="paginationTpl" />
      } @else {
        <div class="overflow-x-auto rounded-xl border border-gefinc-border">
          <table class="w-full text-left text-body-base">
            <thead class="bg-gefinc-surface text-caption uppercase text-gefinc-muted">
              <tr>
                <th class="px-3 py-3">Vencimento</th>
                <th class="px-3 py-3">Descrição e categoria</th>
                <th class="px-3 py-3">Conta</th>
                <th class="px-3 py-3">Parcela</th>
                <th class="px-3 py-3 text-right">Valor</th>
                <th class="px-3 py-3">Status</th>
                <th class="px-3 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              @for (tx of items(); track tx.id) {
                <tr class="border-t border-gefinc-border">
                  <td class="px-3 py-3">{{ br(tx.dueDate) }}</td>
                  <td class="min-w-48 px-3 py-3">
                    <p class="font-medium">{{ tx.description }}</p>
                    @if (tx.splits && tx.splits.length > 0) {
                      <gef-split-badge [splits]="tx.splits" />
                    } @else {
                      <p class="mt-0.5 flex items-center gap-2 text-caption text-gefinc-muted">
                        <span class="h-3 w-3 shrink-0 rounded-full" [style.background]="reference.category(tx.categoryId)?.colorHex" aria-hidden="true"></span>
                        {{ reference.category(tx.categoryId)?.name }}
                      </p>
                    }
                    @if (tx.notes) {
                      <p class="mt-1 max-w-md truncate text-caption text-gefinc-muted" [title]="tx.notes" data-testid="tx-notes">{{ tx.notes }}</p>
                    }
                    @if (tx.tags && tx.tags.length > 0) {
                      <div class="mt-1 flex flex-wrap gap-1" data-testid="tx-tags">
                        @for (tag of tx.tags; track tag.id) {
                          <gef-tag-chip [tag]="tag" />
                        }
                      </div>
                    }
                  </td>
                  <td class="max-w-56 px-3 py-3">
                    <gef-account-badge [account]="accountOf(tx)" [showHolder]="false" />
                    @if (tx.status === 'PAID' && tx.paidFromAccountId) {
                      <p class="mt-0.5 text-caption text-gefinc-muted" data-testid="paid-from">Pago via {{ reference.accountName(tx.paidFromAccountId) }}</p>
                    }
                  </td>
                  <td class="px-3 py-3 text-gefinc-muted">{{ installmentLabel(tx) }}</td>
                  <td class="financial-value whitespace-nowrap px-3 py-3 text-right" [class.text-gefinc-primary]="isIncome(tx)" [class.text-gefinc-danger]="!isIncome(tx)" [attr.data-kind]="isIncome(tx) ? 'income' : 'expense'">
                    <span class="inline-flex items-center justify-end gap-1"><gef-icon [name]="isIncome(tx) ? 'arrow-up' : 'arrow-down'" [size]="14" />{{ signed(tx) }}</span>
                  </td>
                  <td class="px-3 py-3">
                    <span class="inline-flex whitespace-nowrap items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-bold uppercase" [class]="badge(tx).css"><gef-icon [name]="badge(tx).icon" [size]="12" />{{ badge(tx).label }}</span>
                  </td>
                  <td class="px-3 py-2"><div class="flex flex-wrap justify-end gap-2">
                    @if (isLocal(tx)) {
                      <span class="text-caption text-gefinc-warning">Pendente de envio</span>
                    } @else {
                      @if (hasPendingChange(tx)) {
                        <ng-container *ngTemplateOutlet="pendingChangeTpl" />
                      }
                      <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: tx }" />
                    }
                  </div></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <ng-container *ngTemplateOutlet="paginationTpl" />
      }
      <ng-template #pendingChangeTpl>
        <span class="inline-flex items-center gap-1 text-caption text-gefinc-warning" data-testid="pending-change"><gef-icon name="clock" [size]="12" />Pendente de envio</span>
      </ng-template>
      <ng-template #actionsTpl let-tx>
        <gef-action-menu
          [attr.data-tx-id]="tx.id"
          [label]="'Ações para ' + tx.description"
          [heading]="tx.description"
          [items]="menuItemsFor(tx)"
          [unavailable]="refreshingGroups().has(tx.groupId)"
          (selected)="onMenuAction(tx, $event)"
        />
      </ng-template>
      <ng-template #paginationTpl>
        <nav class="flex flex-wrap items-center justify-between gap-2 text-body-base text-gefinc-muted" aria-label="Paginação">
          <span class="whitespace-nowrap">{{ total() }} lançamento(s)</span>
          <span class="flex gap-3">
            <button type="button" class="gef-btn-secondary" [disabled]="page() === 0" (click)="goTo(page() - 1)">Anterior</button>
            <button type="button" class="gef-btn-secondary" [disabled]="(page() + 1) * pageSize >= total()" (click)="goTo(page() + 1)">Próxima</button>
          </span>
        </nav>
      </ng-template>
    </section>
  `,
})
export class TransactionsPage implements OnInit {
  private readonly api = inject(TransactionsApi);
  private readonly tagsApi = inject(TagsApi);
  private readonly notices = inject(NoticeService);
  protected readonly reference = inject(ReferenceData);
  protected readonly viewport = inject(Viewport);
  protected readonly isLocal = inject(PENDING_MARKER);
  protected readonly hasPendingChange = inject(PENDING_CHANGE);
  private readonly offlineWrites = inject(OFFLINE_WRITES);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly freshness = inject(DATA_FRESHNESS);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');

  protected readonly pageSize = PAGE_SIZE;
  /** Filtros iniciais vindos da rota (ex.: toque em um lembrete): `month`, `status` e `kind`. */
  private readonly initial = this.route?.snapshot.queryParamMap;
  private readonly initialMonth = this.initial?.get('month') ?? '';
  private readonly initialKind = this.initial?.get('kind') ?? '';
  private readonly initialStatus = this.initial?.get('status') ?? '';
  protected readonly month = signal(/^\d{4}-(0[1-9]|1[0-2])$/.test(this.initialMonth) ? this.initialMonth : currentMonth());
  protected readonly kind = signal<CategoryType | ''>(this.initialKind === 'EXPENSE' || this.initialKind === 'INCOME' ? this.initialKind : '');
  protected readonly status = signal<TransactionStatus | ''>(this.initialStatus === 'PENDING' || this.initialStatus === 'PAID' ? this.initialStatus : '');
  protected readonly accountId = signal(0);
  protected readonly categoryId = signal(0);
  protected readonly selectedTagIds = signal<number[]>([]);
  protected readonly tagSummary = signal<TagSummary | null>(null);
  /** Período de vencimento (`AAAA-MM-DD`, inclusivo); vazio é sem limite. Com algum limite preenchido, o mês não é usado. */
  protected readonly dateFrom = signal('');
  protected readonly dateTo = signal('');
  protected readonly searchInput = signal('');
  protected readonly searchQuery = signal('');
  protected readonly periodActive = computed(() => this.dateFrom() !== '' || this.dateTo() !== '');
  protected readonly periodError = computed(() =>
    this.dateFrom() && this.dateTo() && this.dateFrom() > this.dateTo() ? 'A data inicial não pode ser após a final.' : null,
  );
  protected readonly page = signal(0);

  protected readonly items = signal<Transaction[]>([]);
  protected readonly total = signal(0);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  /** O erro é falta de conexão (e não uma falha do servidor): a tela mostra o aviso de "Sem conexão". */
  protected readonly loadOffline = signal(false);
  /** De quando é a lista, se veio da cópia local do aparelho (`null`: do servidor). */
  private readonly staleAt = signal<Date | null>(null);
  protected readonly emptyTitle = computed(() => {
    const since = this.staleAt();
    if (since) {
      return `Nenhum lançamento na última sincronização (${formatSyncedAt(since)})`;
    }
    if (this.searchQuery()) {
      return 'Nenhum lançamento encontrado';
    }
    return this.periodActive() ? 'Nenhum lançamento no período' : 'Nenhum lançamento neste mês';
  });
  protected readonly emptyHint = computed(() => {
    if (this.staleAt()) {
      return 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.';
    }
    const q = this.searchQuery();
    if (q) {
      return `Nenhum lançamento corresponde a "${q}".`;
    }
    return this.periodActive() ? 'Cadastre um lançamento ou ajuste o período.' : 'Cadastre um lançamento ou escolha outro mês.';
  });
  protected readonly message = signal<string | null>(null);
  protected readonly formOpen = signal(false);
  protected readonly filtersOpen = signal(false);
  protected readonly tagsOpen = signal(false);
  protected readonly kindOptions: SelectOption[] = [
    { value: '', label: 'Receitas e despesas' },
    { value: 'EXPENSE', label: 'Despesas' },
    { value: 'INCOME', label: 'Receitas' },
  ];
  protected readonly statusOptions = computed<SelectOption[]>(() => {
    const income = this.kind() === 'INCOME';
    return [
      { value: '', label: 'Todos os status' },
      { value: 'PENDING', label: income ? 'A receber' : 'Pendentes' },
      { value: 'PAID', label: income ? 'Recebidas' : 'Pagos' },
    ];
  });
  protected readonly accountOptions = computed<SelectOption[]>(() => [
    { value: 0, label: 'Todas as contas' },
    ...this.reference.accounts().map((a) => ({ value: a.id, label: a.name })),
  ]);
  protected readonly categoryOptions = computed<SelectOption[]>(() => [
    { value: 0, label: 'Todas as categorias' },
    ...this.reference.categories().map((c) => ({ value: c.id, label: c.name })),
  ]);
  protected readonly activeFilters = computed(
    () => [this.kind() !== '', this.status() !== '', this.accountId() !== 0, this.categoryId() !== 0, this.selectedTagIds().length > 0, this.periodActive()].filter(Boolean).length,
  );
  protected readonly panel = signal<Panel | null>(null);
  /**
   * Grupos alterados por uma ação cuja recarga ainda não chegou: a linha na tela é a antiga, e agir sobre ela
   * reenviaria dados já substituídos. É por grupo porque descrição, valor e antecipação mudam outras ocorrências.
   */
  protected readonly refreshingGroups = signal<ReadonlySet<number>>(new Set());
  /** Ação do painel em andamento: toques repetidos não registram a operação de novo. */
  protected readonly acting = signal(false);
  protected readonly confirming = signal<Confirming | null>(null);
  protected readonly confirmError = signal<string | null>(null);

  /** Aviso das ações do painel (pagar, editar, novo valor): aparece dentro do painel, pois o aviso da página fica atrás do fundo do painel. */
  protected readonly panelError = signal<string | null>(null);
  protected paymentDate = todayIso();
  protected readonly paidFromAccountId = signal<number | null>(null);
  protected readonly payerAccounts = computed(() => transferableAccounts(this.reference.accounts()));
  protected editDescription = '';
  protected editDueDate = '';
  protected editNotes = '';
  protected readonly editAmount = signal<string | null>(null);
  protected readonly editCategory = signal(0);
  protected readonly editTagIds = signal<number[]>([]);
  protected readonly editSplitEnabled = signal(false);
  protected readonly editSplitRows = signal<SplitDraftRow[]>([]);
  /** Alcance do novo valor ou categoria: só a ocorrência (padrão) ou desta em diante. */
  protected readonly editScope = signal<'SINGLE' | 'NEXT'>('SINGLE');
  /** Só categorias do mesmo tipo (receita ou despesa) da atual. */
  protected readonly editSplitCategories = computed(() => {
    const categories = this.reference.categories();
    const type = categories.find((c) => c.id === this.panel()?.tx.categoryId)?.type;
    return categories.filter((c) => c.type === type);
  });
  protected readonly editCategoryOptions = computed<SelectOption[]>(() =>
    this.editSplitCategories().map((c) => ({ value: c.id, label: c.name })),
  );

  protected readonly holderView = inject(HolderViewService);
  private readonly prefill = inject(TransactionPrefillService);
  protected readonly formInitial = signal<TransactionGroupInput | null>(null);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private loadSub: Subscription | null = null;
  private summarySub: Subscription | null = null;
  private loadSeq = 0;

  private readonly incomeIds = computed(
    () => new Set(this.reference.categories().filter((c) => c.type === 'INCOME').map((c) => c.id)),
  );

  /** Os mesmos filtros da listagem, para o arquivo sair igual ao que está na tela. */
  protected readonly exportContext = computed<ExportContext>(() => ({
    month: this.periodActive() ? null : this.month(),
    dateFrom: this.dateFrom() || undefined,
    dateTo: this.dateTo() || undefined,
    kind: this.kind() || undefined,
    status: this.status() || undefined,
    accountId: this.accountId() || undefined,
    categoryId: this.categoryId() || undefined,
    holderType: this.holderView.effective(),
    tagIds: this.selectedTagIds().length > 0 ? this.selectedTagIds() : undefined,
    q: this.searchQuery() || undefined,
  }));

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.clearSearchTimer();
      this.loadSub?.unsubscribe();
      this.summarySub?.unsubscribe();
    });
    // Qualquer mudança de mês, busca ou filtro volta à primeira página e recarrega.
    effect(() => {
      this.month();
      this.kind();
      this.status();
      this.accountId();
      this.categoryId();
      this.selectedTagIds();
      this.dateFrom();
      this.dateTo();
      this.searchQuery();
      this.holderView.effective();
      untracked(() => {
        this.page.set(0);
        this.load();
      });
    });
    // Conflito de edição entre dispositivos ou dados alterados (envio das pendências, leitura que chegou depois da
    // cópia local): atualiza a mesma consulta sem desmontar a lista, para não perder a posição.
    effect(() => {
      // Os dois sinais são lidos sempre: com o `||` direto, depois de um 409 o efeito deixaria de ouvir o segundo.
      const stale = this.notices.staleVersionCount();
      const changed = this.notices.dataChangedCount();
      if (stale > 0 || changed > 0) {
        untracked(() => this.load({ keepList: true }));
      }
    });
  }

  ngOnInit(): void {
    this.reference.refresh();
    this.reference.refreshTags();
    const pending = this.prefill.take();
    if (pending) {
      this.formInitial.set({
        recurrenceType: pending.recurrenceType,
        description: pending.description ?? '',
        accountId: pending.accountId,
        categoryId: pending.categoryId,
        totalAmount: pending.amount,
        totalInstallments: pending.recurrenceType === 'INSTALLMENT' ? pending.installments : undefined,
        purchaseDate: pending.purchaseDate,
        firstDueDate: pending.firstDueDate ?? undefined,
      });
      this.formOpen.set(true);
    }
  }

  /** Limpa o período e volta ao mês atual. */
  protected clearPeriod(): void {
    this.dateFrom.set('');
    this.dateTo.set('');
    this.month.set(currentMonth());
  }

  protected onSearchInput(value: string): void {
    this.searchInput.set(value);
    this.clearSearchTimer();
    const trimmed = value.trim();
    if (trimmed === this.searchQuery()) {
      return;
    }
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.searchQuery.set(trimmed);
    }, SEARCH_DEBOUNCE_MS);
  }

  protected clearSearch(): void {
    this.clearSearchTimer();
    this.searchInput.set('');
    this.searchQuery.set('');
  }

  private clearSearchTimer(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  /**
   * `keepList` recarrega sem trocar a lista pelo "carregando", para não perder a rolagem. `focusTx` é o
   * lançamento cujo menu recebe o foco caso a recarga o tenha derrubado (só vale com `keepList`); sem ele, vale o
   * lançamento que está com o foco, o que cobre a recarga que substitui outra ainda em andamento.
   */
  protected load(options: { keepList?: boolean; focusTx?: number } = {}): void {
    this.loadSub?.unsubscribe();
    this.loadSub = null;
    this.summarySub?.unsubscribe();
    this.summarySub = null;
    if (this.periodError()) {
      // Período invertido: a tela avisa em vez de chamar o servidor.
      this.loading.set(false);
      this.loadError.set(null);
      this.items.set([]);
      this.total.set(0);
      this.tagSummary.set(null);
      return;
    }
    // Sem lista na tela (erro) não há o que manter: mostra o carregando, e não um falso "vazio".
    if (!options.keepList || this.loadError()) {
      this.loading.set(true);
    }
    this.loadError.set(null);
    const seq = ++this.loadSeq;
    const tagIds = this.selectedTagIds();
    this.loadSub = this.api
      .list({
        month: this.periodActive() ? undefined : this.month(),
        dateFrom: this.dateFrom() || undefined,
        dateTo: this.dateTo() || undefined,
        kind: this.kind() || undefined,
        status: this.status() || undefined,
        accountId: this.accountId() || undefined,
        categoryId: this.categoryId() || undefined,
        holderType: this.holderView.effective() ?? undefined,
        tagIds: tagIds.length > 0 ? tagIds : undefined,
        q: this.searchQuery() || undefined,
        page: this.page(),
        size: PAGE_SIZE,
      })
      .subscribe({
        next: (result) => {
          if (seq !== this.loadSeq) {
            return;
          }
          const focusTx = options.keepList ? (options.focusTx ?? this.focusedTxId()) : undefined;
          this.items.set(result.content);
          this.total.set(result.totalElements);
          this.staleAt.set(this.freshness());
          this.loading.set(false);
          this.refreshingGroups.set(new Set());
          if (focusTx !== undefined) {
            afterNextRender(() => this.restoreFocus(focusTx), { injector: this.injector });
          }
        },
        error: (e: unknown) => {
          if (seq !== this.loadSeq) {
            return;
          }
          // Lido antes de a lista dar lugar ao aviso de erro, que leva junto o botão com o foco.
          const focusTx = options.keepList ? (options.focusTx ?? this.focusedTxId()) : undefined;
          const problem = toProblem(e);
          this.loadError.set(messageFor(problem));
          this.loadOffline.set(isOfflineProblem(problem));
          this.loading.set(false);
          if (focusTx !== undefined) {
            afterNextRender(() => this.restoreFocus(focusTx), { injector: this.injector });
          }
        },
      });
    if (tagIds.length > 0) {
      this.summarySub = this.tagsApi
        .summary({
          month: this.periodActive() ? undefined : this.month(),
          dateFrom: this.dateFrom() || undefined,
          dateTo: this.dateTo() || undefined,
          holderType: this.holderView.effective() ?? undefined,
          tagIds,
        })
        .subscribe({
          next: (summary) => {
            if (seq === this.loadSeq) {
              this.tagSummary.set(summary);
            }
          },
          error: () => {
            if (seq === this.loadSeq) {
              this.tagSummary.set(null);
            }
          },
        });
    } else {
      this.tagSummary.set(null);
    }
  }

  /** Lançamento cujo menu está com o foco, se houver. */
  private focusedTxId(): number | undefined {
    const menu = document.activeElement?.closest('[data-tx-id]');
    return menu && this.host.nativeElement.contains(menu) ? Number(menu.getAttribute('data-tx-id')) : undefined;
  }

  /** Depois da recarga a linha pode ter mudado de lugar ou saído da lista, e o foco se perde com ela. */
  private restoreFocus(txId: number): void {
    const trigger = this.host.nativeElement.querySelector<HTMLElement>(`[data-tx-id="${txId}"] button`);
    // Sem rolar: manter a posição da lista vale mais do que seguir o item.
    focusIfLost(trigger ?? this.title()?.nativeElement);
  }

  /** Recarga depois de uma ação sobre um lançamento: a lista fica na tela. */
  private reloadAfter(tx: Transaction): void {
    this.refreshingGroups.update((groups) => new Set(groups).add(tx.groupId));
    this.load({ keepList: true, focusTx: tx.id });
  }

  protected goTo(page: number): void {
    this.page.set(page);
    this.load();
  }

  protected closeForm(): void {
    this.formOpen.set(false);
    this.formInitial.set(null);
  }

  protected onCreated(): void {
    this.closeForm();
    this.load();
    this.notices.toast('Lançamento registrado.');
  }

  protected br(iso: string): string {
    return isoToBR(iso);
  }

  protected money(value: string): string {
    return formatBRL(value);
  }

  protected isCard(tx: Transaction): boolean {
    return this.reference.accounts().find((a) => a.id === tx.accountId)?.type === 'CREDIT_CARD';
  }

  protected isStoreCredit(tx: Transaction): boolean {
    return this.reference.accounts().find((a) => a.id === tx.accountId)?.type === 'STORE_CREDIT';
  }

  /** Conta do lançamento para o selo; sem a conta carregada ainda mostra um traço. */
  protected accountOf(tx: Transaction): AccountLike {
    return this.reference.account(tx.accountId) ?? { name: '—', type: 'CHECKING' };
  }

  protected isIncome(tx: Transaction): boolean {
    return this.incomeIds().has(tx.categoryId);
  }

  protected incomeHint(date: string): string {
    return incomeDateHint(date, todayIso());
  }

  protected isFuture(tx: Transaction): boolean {
    return tx.dueDate > todayIso();
  }

  /** Receber só vale para receita ainda pendente (futura); "Antecipar" enquanto a data não chegou. */
  protected payLabel(tx: Transaction): string {
    if (!this.isIncome(tx)) {
      return 'Pagar';
    }
    if (this.isCard(tx)) {
      return 'Receber';
    }
    return this.isFuture(tx) ? 'Antecipar recebimento' : 'Receber';
  }

  /** Receita liquidada pela data: só a receita fora de cartão. Em cartão (legado) vale a regra de despesa. */
  protected settlesByDate(tx: Transaction): boolean {
    return this.isIncome(tx) && !this.isCard(tx) && !this.isStoreCredit(tx);
  }

  /** Despesa (e receita legada em cartão) só edita valor/vencimento pendente; receita fora de cartão também depois de recebida. */
  protected canEditFinancial(tx: Transaction): boolean {
    return this.settlesByDate(tx) || tx.status === 'PENDING';
  }

  /** Receita já na conta (data de hoje ou anterior) não volta a pendente: só a antecipada (data futura) desfaz. */
  protected canUndo(tx: Transaction): boolean {
    return tx.status === 'PAID' && (!this.settlesByDate(tx) || this.isFuture(tx));
  }

  protected menuItemsFor(tx: Transaction): ActionMenuItem[] {
    const actions: ActionMenuItem[] = [];
    if (tx.status === 'PENDING') {
      actions.push({ id: 'pay', label: this.payLabel(tx), icon: 'check', tone: 'primary' });
    }
    actions.push({ id: 'edit', label: 'Editar', icon: 'edit' });
    if (this.canUndo(tx)) {
      actions.push({ id: 'unpay', label: 'Desfazer', icon: 'undo' });
    }
    if (tx.recurrenceType === 'FIXED' && tx.status === 'PENDING') {
      actions.push({ id: 'amount', label: 'Alterar valor daqui', icon: 'edit' });
      actions.push({ id: 'end', label: 'Encerrar aqui', icon: 'close' });
    }
    if (tx.recurrenceType === 'INSTALLMENT' && (this.isCard(tx) || this.isStoreCredit(tx))) {
      actions.push({ id: 'anticipate', label: 'Antecipar parcelas', icon: 'clock' });
    }
    actions.push({ id: 'delete', label: 'Excluir', icon: 'trash', tone: 'danger' });
    return actions;
  }

  protected onMenuAction(tx: Transaction, actionId: string): void {
    // O menu pode ter sido aberto antes de a ação anterior terminar.
    if (this.refreshingGroups().has(tx.groupId)) {
      return;
    }
    switch (actionId) {
      case 'pay':
        this.openPay(tx);
        break;
      case 'edit':
        this.openEdit(tx);
        break;
      case 'unpay':
        this.unpay(tx);
        break;
      case 'amount':
        this.openAmount(tx);
        break;
      case 'end':
        this.askEnd(tx);
        break;
      case 'anticipate':
        this.openAnticipate(tx);
        break;
      case 'delete':
        this.openDelete(tx);
        break;
    }
  }

  protected installmentLabel(tx: Transaction): string {
    if (tx.recurrenceType === 'INSTALLMENT') {
      return `${tx.installmentNumber}/${tx.totalInstallments}`;
    }
    return tx.recurrenceType === 'FIXED' ? 'Fixo' : '—';
  }

  /** Selo de status conforme o manual de identidade visual (pendente, pago, vencido). */
  protected badge(tx: Transaction): { label: string; css: string; icon: string } {
    const income = this.isIncome(tx);
    if (tx.status === 'PAID') {
      return { label: income ? 'Recebido' : 'Pago', icon: 'check', css: 'border-gefinc-primary/25 bg-gefinc-primary/10 text-gefinc-primary' };
    }
    if (tx.overdue && !income) {
      return { label: 'Vencido', icon: 'alert', css: 'border-gefinc-danger/25 bg-gefinc-danger/10 text-gefinc-danger' };
    }
    return { label: income ? 'A receber' : 'Pendente', icon: 'clock', css: 'border-gefinc-warning/25 bg-gefinc-warning/10 text-gefinc-warning' };
  }

  /** Valor com sinal: receita com "+" e despesa com "−", para não depender só da cor. */
  protected signed(tx: Transaction): string {
    return `${this.isIncome(tx) ? '+' : '\u2212'} ${this.money(tx.amount)}`;
  }

  protected openPay(tx: Transaction): void {
    this.paymentDate = todayIso();
    const payers = this.payerAccounts();
    this.paidFromAccountId.set(this.isStoreCredit(tx) && payers.length === 1 ? payers[0].id : null);
    this.panelError.set(null);
    this.panel.set({ kind: 'pay', tx });
  }

  protected openAnticipate(tx: Transaction): void {
    this.panelError.set(null);
    this.panel.set({ kind: 'anticipate', tx });
  }

  protected onAnticipated(tx: Transaction): void {
    this.panel.set(null);
    this.notices.toast('Parcelas antecipadas com sucesso.');
    this.reloadAfter(tx);
  }

  protected openEdit(tx: Transaction): void {
    this.editDescription = tx.description;
    this.editAmount.set(tx.amount);
    this.editDueDate = tx.dueDate;
    this.editCategory.set(tx.categoryId);
    this.editNotes = tx.notes ?? '';
    this.editTagIds.set((tx.tags ?? []).map((t) => t.id));
    const hasSplits = (tx.splits?.length ?? 0) >= 2 && tx.recurrenceType !== 'FIXED';
    this.editSplitEnabled.set(hasSplits);
    this.editSplitRows.set(
      hasSplits
        ? (tx.splits ?? []).map((s) => ({ categoryId: s.categoryId, amount: s.amount, note: s.note ?? '' }))
        : [],
    );
    this.editScope.set('SINGLE');
    this.panelError.set(null);
    this.panel.set({ kind: 'edit', tx });
  }

  protected onEditSplitToggle(tx: Transaction, event: Event): void {
    const enabled = (event.target as HTMLInputElement).checked;
    this.editSplitEnabled.set(enabled);
    this.panelError.set(null);
    if (enabled && this.editSplitRows().length < 2) {
      const targetAmount = this.canEditFinancial(tx) ? this.editAmount() : tx.amount;
      this.editSplitRows.set(createDefaultSplitRows(this.editCategory(), targetAmount));
    }
  }

  private notesChanged(tx: Transaction): boolean {
    return this.editNotes.trim() !== (tx.notes ?? '').trim();
  }

  private tagsChanged(tx: Transaction): boolean {
    const prev = (tx.tags ?? []).map((t) => t.id).sort((a, b) => a - b);
    const next = [...this.editTagIds()].sort((a, b) => a - b);
    return prev.length !== next.length || prev.some((id, idx) => id !== next[idx]);
  }

  protected amountChanged(tx: Transaction): boolean {
    const amount = this.editAmount();
    return this.canEditFinancial(tx) && !!amount && amount !== tx.amount;
  }

  private categoryChanged(tx: Transaction): boolean {
    return this.editCategory() !== tx.categoryId;
  }

  /** O novo valor só segue para as próximas num fixo pendente; na parcela e no já recebido ele é só deste. */
  private amountReachesNext(tx: Transaction): boolean {
    return tx.recurrenceType === 'FIXED' && tx.status === 'PENDING' && this.amountChanged(tx);
  }

  protected amountOnlyThis(tx: Transaction): boolean {
    return tx.recurrenceType !== 'VARIABLE' && this.amountChanged(tx) && !this.amountReachesNext(tx);
  }

  /**
   * Campo que recebe o foco ao abrir o painel, só no desktop: em tela compacta ou com ponteiro grosso (celular deitado,
   * tablet) o foco fica no "Fechar", para o teclado não abrir sozinho. A antecipação carrega depois de aberta.
   */
  protected panelFocus(): string | null {
    const kind = this.panel()?.kind;
    if (!kind || this.viewport.compact() || window.matchMedia?.('(pointer: coarse)').matches) {
      return null;
    }
    return { edit: '#editDescription', amount: 'gef-money-input input', pay: '#paymentDate', anticipate: null }[kind];
  }

  /** Um único diálogo para valor e categoria, em fixo ou parcelado. */
  protected asksScope(tx: Transaction): boolean {
    if (this.editSplitEnabled() || (tx.splits?.length ?? 0) > 0) {
      return false;
    }
    return tx.recurrenceType !== 'VARIABLE' && (this.amountReachesNext(tx) || this.categoryChanged(tx));
  }

  protected scopeLegend(tx: Transaction): string {
    if (!this.categoryChanged(tx)) {
      return 'Aplicar o novo valor em';
    }
    return this.amountReachesNext(tx) ? 'Aplicar o novo valor e a nova categoria em' : 'Aplicar a nova categoria em';
  }

  protected nextWarning(tx: Transaction): string {
    const income = this.isIncome(tx);
    const settled = income ? 'recebid' : 'pag';
    let text = `Os já ${settled}os não mudam`;
    if (tx.status === 'PAID') {
      // O valor novo ainda é gravado nesta, pelo PATCH que segue o lote; a categoria dela é que não muda.
      text = this.amountChanged(tx)
        ? `Os outros já ${settled}os não mudam. Nesta, que já está ${settled}a, a categoria não muda`
        : `${text}, inclusive esta, que já está ${settled}a`;
    }
    text += '.';
    if (tx.recurrenceType === 'FIXED') {
      const what = [this.amountReachesNext(tx) ? 'valor' : null, this.categoryChanged(tx) ? 'categoria' : null].filter(Boolean).join(' e ');
      text += ` Sobrescreve ajustes pontuais de ${what} das próximas ocorrências pendentes.`;
    }
    return `${text} O vencimento vale só para esta.`;
  }

  protected repeatsInMonth(tx: Transaction): boolean {
    return tx.recurrenceFrequency === 'WEEKLY' || tx.recurrenceFrequency === 'BIWEEKLY';
  }

  protected dueDateLabel(tx: Transaction): string {
    return isoToBR(tx.dueDate);
  }

  protected openAmount(tx: Transaction): void {
    this.editAmount.set(tx.amount);
    this.panelError.set(null);
    this.panel.set({ kind: 'amount', tx });
  }

  protected openDelete(tx: Transaction): void {
    const impact$ = this.offlineWrites ? this.api.groupImpact(tx.groupId).pipe(timeout({ first: IMPACT_WAIT_MS })) : this.api.groupImpact(tx.groupId);
    impact$.subscribe({
      next: (impact) => {
        this.confirmError.set(null);
        this.confirming.set({ kind: 'delete', tx, impact });
      },
      error: (e: unknown) => {
        // App móvel: sem conexão (ou rede que não responde) a exclusão ainda é possível, sem o impacto calculado;
        // fica guardada e o servidor a aplica ao reconectar, preservando o que já foi pago.
        if (this.offlineWrites && (e instanceof TimeoutError || isOfflineProblem(toProblem(e)))) {
          this.confirmError.set(null);
          this.confirming.set({ kind: 'delete', tx, impact: null, unavailable: e instanceof TimeoutError ? 'slow' : 'offline' });
          return;
        }
        this.message.set(messageFor(toProblem(e)));
      },
    });
  }

  protected confirmPay(tx: Transaction): void {
    const income = this.isIncome(tx);
    if (!this.paymentDate) {
      this.panelError.set('Informe uma data válida (dd/mm/aaaa).');
      return;
    }
    const storeCredit = this.isStoreCredit(tx);
    const paidFrom = storeCredit ? this.paidFromAccountId() : null;
    if (storeCredit && !paidFrom) {
      this.panelError.set('Escolha de qual conta o pagamento saiu.');
      return;
    }
    this.run(
      tx,
      this.api.pay(tx.id, this.paymentDate, undefined, paidFrom ?? undefined),
      income ? 'Recebimento registrado.' : 'Pagamento registrado.',
      () => this.unpay(tx, false),
    );
  }

  protected unpay(tx: Transaction, announce = true): void {
    this.run(tx, this.api.unpay(tx.id), announce ? (this.isIncome(tx) ? 'Recebimento desfeito.' : 'Pagamento desfeito.') : undefined);
  }

  protected confirmEdit(tx: Transaction): void {
    const description = this.editDescription.trim();
    if (!description) {
      this.panelError.set('Informe a descrição.');
      return;
    }
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      this.panelError.set('Descrição muito longa.');
      return;
    }
    const financial = this.canEditFinancial(tx);
    const amount = financial ? this.editAmount() : null;
    if (financial && !amount) {
      return;
    }
    if (financial && !this.isCard(tx) && !this.editDueDate) {
      this.panelError.set('Informe uma data válida (dd/mm/aaaa).');
      return;
    }
    if (this.editScope() === 'NEXT' && this.asksScope(tx)) {
      this.applyFromOccurrence(tx, description);
      return;
    }
    const hadSplits = (tx.splits?.length ?? 0) > 0;
    const isSplit = this.editSplitEnabled() && tx.recurrenceType !== 'FIXED';
    let splitsPatch: { splits?: Transaction['splits'] extends (infer _)[] | undefined ? { categoryId: number; amount: string; note?: string }[] : never } = {};
    if (isSplit) {
      const targetAmount = financial && amount ? amount : tx.amount;
      const check = validateSplitRows(this.editSplitRows(), targetAmount);
      if (!check.valid) {
        this.panelError.set(check.error);
        return;
      }
      splitsPatch = { splits: check.inputs };
    } else if (hadSplits) {
      splitsPatch = { splits: [] };
    }
    this.run(
      tx,
      this.api.patch(tx.id, {
        description,
        ...(financial && amount ? { amount } : {}),
        ...(financial && !this.isCard(tx) ? { dueDate: this.editDueDate } : {}),
        ...(!isSplit && (this.categoryChanged(tx) || hadSplits) ? { categoryId: this.editCategory() } : {}),
        ...(this.notesChanged(tx) ? { notes: this.editNotes.trim() } : {}),
        ...(this.tagsChanged(tx) ? { tagIds: this.editTagIds() } : {}),
        ...splitsPatch,
        version: tx.version,
      }),
      'Lançamento atualizado.',
    );
  }

  /**
   * "Esta e as próximas": primeiro a alteração em lote (só online; se falhar, nada mais é enviado) e depois, se
   * mudou algo que vale só para esta (descrição, vencimento ou valor de parcela), o PATCH com a versão devolvida.
   */
  private applyFromOccurrence(tx: Transaction, description: string): void {
    if (this.acting()) {
      return;
    }
    const newAmount = this.editAmount();
    const amount = this.amountReachesNext(tx) && newAmount ? newAmount : undefined;
    const categoryId = this.categoryChanged(tx) ? this.editCategory() : undefined;
    const rest = {
      ...(description !== tx.description ? { description } : {}),
      ...(!amount && newAmount && this.amountChanged(tx) ? { amount: newAmount } : {}),
      ...(this.canEditFinancial(tx) && !this.isCard(tx) && this.editDueDate !== tx.dueDate ? { dueDate: this.editDueDate } : {}),
      ...(this.notesChanged(tx) ? { notes: this.editNotes.trim() } : {}),
      ...(this.tagsChanged(tx) ? { tagIds: this.editTagIds() } : {}),
    };
    const applied =
      amount && categoryId ? 'O valor e a categoria foram atualizados' : categoryId ? 'A categoria foi atualizada' : 'O valor foi atualizado';
    this.acting.set(true);
    this.message.set(null);
    this.panelError.set(null);
    const finish = (): void => {
      this.acting.set(false);
      this.panel.set(null);
    };
    const done = (skipped: number): void => {
      finish();
      this.reloadAfter(tx);
      if (skipped > 0) {
        this.notices.toast(`Lançamento atualizado. ${keptSplitsNote(skipped)}`, {
          tone: 'warning',
          durationMs: SKIPPED_SPLITS_TOAST_MS,
        });
      } else {
        this.notices.toast('Lançamento atualizado.');
      }
    };
    this.api.changeAmount(tx.groupId, tx.dueDate.slice(0, 7), amount, tx.installmentNumber, categoryId).subscribe({
      next: (group) => {
        const skipped = group.skippedSplitCount ?? 0;
        if (Object.keys(rest).length === 0) {
          done(skipped);
          return;
        }
        const version = group.transactions.find((t) => t.id === tx.id)?.version ?? tx.version;
        this.api.patch(tx.id, { ...rest, version }).subscribe({
          next: () => done(skipped),
          error: (e: unknown) => {
            finish();
            // Recarga completa: o aviso fica no topo da página e precisa ser visto.
            this.load();
            // Com divididos de fora, pode ser que nenhuma categoria tenha mudado: não afirmar que mudou.
            const outcome = skipped > 0 ? 'A troca de categoria foi aplicada' : applied;
            const note = skipped > 0 ? ` ${keptSplitsNote(skipped)}` : '';
            this.message.set(`${outcome} desta ocorrência em diante, mas as demais alterações não foram salvas: ${messageFor(toProblem(e))}${note}`);
          },
        });
      },
      error: (e: unknown) => {
        this.acting.set(false);
        this.panelError.set(messageFor(toProblem(e)));
      },
    });
  }

  protected confirmAmount(tx: Transaction): void {
    const amount = this.editAmount();
    if (amount) {
      this.run(tx, this.api.changeAmount(tx.groupId, tx.dueDate.slice(0, 7), amount, tx.installmentNumber), 'Valor atualizado.');
    }
  }

  protected askEnd(tx: Transaction): void {
    this.confirmError.set(null);
    this.confirming.set({ kind: 'end', tx });
  }

  protected endMonthLabel(tx: Transaction): string {
    const [year, month] = tx.dueDate.slice(0, 7).split('-');
    return `${month}/${year}`;
  }

  protected confirmLabel(): string {
    const c = this.confirming();
    if (!c) {
      return 'Excluir';
    }
    return c.kind === 'end' ? 'Encerrar lançamento' : `Excluir "${c.tx.description}"`;
  }

  protected closeConfirm(): void {
    if (!this.acting()) {
      this.confirming.set(null);
      this.confirmError.set(null);
    }
  }

  protected confirmAction(): void {
    const c = this.confirming();
    if (!c || this.acting()) {
      return;
    }
    this.acting.set(true);
    this.confirmError.set(null);
    const request: Observable<unknown> = c.kind === 'end' ? this.api.endGroup(c.tx.groupId, c.tx.dueDate.slice(0, 7)) : this.api.deleteGroup(c.tx.groupId);
    request.subscribe({
      next: (result) => {
        this.acting.set(false);
        this.confirming.set(null);
        this.load();
        // `true` na exclusão: só foi guardada (sem conexão); o texto diz o que de fato aconteceu.
        this.notices.toast(
          c.kind === 'end'
            ? 'Lançamento encerrado.'
            : result === true
              ? 'Exclusão registrada. Será aplicada quando a conexão voltar.'
              : 'Lançamento excluído.',
        );
      },
      error: (e: unknown) => {
        this.acting.set(false);
        this.confirmError.set(messageFor(toProblem(e)));
      },
    });
  }

  private run(
    tx: Transaction,
    request: { subscribe: (observer: { next: () => void; error: (e: unknown) => void }) => unknown },
    success?: string,
    undo?: () => void,
  ): void {
    if (this.acting()) {
      return;
    }
    this.acting.set(true);
    this.message.set(null);
    this.panelError.set(null);
    request.subscribe({
      next: () => {
        this.acting.set(false);
        this.panel.set(null);
        this.reloadAfter(tx);
        if (success) {
          this.notices.toast(success, { undo });
        }
      },
      error: (e: unknown) => {
        this.acting.set(false);
        // com o painel aberto o erro fica dentro dele (o da página estaria atrás do fundo do painel)
        const text = messageFor(toProblem(e));
        if (this.panel()) {
          this.panelError.set(text);
        } else {
          this.message.set(text);
        }
      },
    });
  }
}
