import { NgTemplateOutlet } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ERROR_CODES, type Account, type AccountUsage, type HolderType } from '@gefinc/core-models';
import { ActionMenu, type ActionMenuItem } from '../action-menu/action-menu';
import { AccountsApi, BalancesApi, DATA_FRESHNESS, NoticeService, ReferenceData, formatSyncedAt, isOfflineProblem, messageFor, toProblem } from '../api';
import { BalanceValue } from '../balances/balance-value';
import { ConfirmDialog } from '../layout/confirm-dialog';
import { Sheet } from '../layout/sheet';
import { EmptyView, ErrorView, LoadingView } from '../state-views/state-views';
import { TransferForm } from '../transfers/transfer-form';
import { Viewport } from '../viewport/viewport';
import { AccountBadge } from './account-badge';
import { ACCOUNT_TYPE_LABELS, AccountForm, HOLDER_LABELS } from './account-form';
import { canTransfer, holdsBalance, transferableAccounts } from './account-rules';
import { Icon } from '../icons/icon';
import { blockedAccountMessage } from './account-usage';
import { CreditLimitBar } from './credit-limit-bar';

/** Cadastro de contas bancárias, dinheiro e cartões de crédito (FR-011 a FR-013). */
@Component({
  selector: 'gef-accounts-page',
  imports: [AccountBadge, AccountForm, ActionMenu, BalanceValue, ConfirmDialog, CreditLimitBar, EmptyView, ErrorView, Icon, LoadingView, NgTemplateOutlet, Sheet, TransferForm],
  template: `
    <section class="space-y-4">
      <header class="space-y-3">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 class="text-title-lg font-bold">Contas e cartões</h1>
          <div class="flex flex-wrap items-stretch justify-end gap-2 sm:items-center sm:justify-end" data-testid="accounts-header-actions">
            <button
              type="button"
              class="gef-btn-secondary inline-flex flex-1 basis-[8.5rem] items-center justify-center gap-2 text-center sm:flex-none sm:basis-auto"
              data-testid="transfer-button"
              [disabled]="!canTransferAny()"
              [attr.aria-describedby]="canTransferAny() ? null : 'transfer-hint'"
              (click)="startTransfer()"
            ><gef-icon name="transfer" [size]="18" />Transferir</button>
            <button
              type="button"
              class="gef-btn-primary inline-flex w-auto flex-1 basis-[8.5rem] items-center justify-center gap-2 text-center sm:flex-none sm:basis-auto"
              (click)="startCreate()"
            ><gef-icon name="plus" [size]="18" />Nova conta</button>
          </div>
        </div>
        @if (!loading() && !loadError() && !canTransferAny()) {
          <p id="transfer-hint" class="text-caption text-gefinc-muted" data-testid="transfer-hint">Para transferir, cadastre pelo menos duas contas bancárias ou de dinheiro ativas.</p>
        }
      </header>

      @if (message(); as text) {
        <p class="gef-alert-error" role="alert">{{ text }}</p>
      }
      @if (balancesError(); as text) {
        <div class="gef-alert-error flex flex-wrap items-center justify-between gap-3" role="alert" data-testid="balances-error">
          <span>{{ text }}</span>
          <button type="button" class="gef-btn-secondary" (click)="loadBalances()">Tentar novamente</button>
        </div>
      }

      <div [class]="viewport.compact() ? 'space-y-4' : 'overflow-hidden rounded-xl border border-gefinc-border'" data-testid="accounts-list">
      <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between" [class]="viewport.compact() ? '' : 'border-b border-gefinc-border px-4 py-3'">
        @if (showHolderFilter()) {
          <div class="flex gap-1 rounded-xl border border-gefinc-border p-1 sm:ml-auto" role="radiogroup" aria-label="Filtrar por titular" data-field="holderFilter">
            @for (option of holderFilters; track option.value) {
              <label class="gef-segment border-transparent px-1.5 text-center has-[:checked]:border-gefinc-primary sm:px-3 text-caption leading-tight sm:min-h-[2.125rem] sm:whitespace-nowrap sm:py-1 sm:text-body-base">
                <input type="radio" name="holderFilter" [checked]="holderFilter() === option.value" (change)="holderFilter.set(option.value)" />
                @if (viewport.compact() && option.value !== 'ALL') {
                  <span><span aria-hidden="true">{{ option.value }}</span><span class="sr-only">{{ option.label }}</span></span>
                } @else {
                  <span>{{ option.label }}</span>
                }
              </label>
            }
          </div>
        }
        <label class="gef-switch-row self-start sm:order-first sm:self-auto">
          <input type="checkbox" class="gef-switch" [checked]="showInactive()" (change)="toggleInactive($event)" />
          <span>Mostrar inativas</span>
        </label>
      </div>

      @if (loading()) {
        <gef-loading variant="list" message="Carregando contas…" />
      } @else if (loadError()) {
        <gef-error [message]="loadError()!" [variant]="loadOffline() ? 'offline' : 'error'" (retry)="load()" />
      } @else if (accounts().length === 0) {
        <gef-empty
          icon="accounts"
          [title]="staleAt() ? 'Nenhuma conta na última sincronização (' + sync(staleAt()!) + ')' : 'Nenhuma conta cadastrada'"
          [hint]="staleAt() ? 'Estes são os dados salvos neste aparelho; podem estar desatualizados. Conecte-se para atualizar.' : 'Cadastre uma conta, o dinheiro em espécie ou um cartão de crédito para começar.'"
        >
          <button type="button" class="gef-btn-secondary" (click)="startCreate()">Nova conta</button>
        </gef-empty>
      } @else if (viewport.compact()) {
        <ul class="space-y-3">
          @for (account of visible(); track account.id) {
            <li data-testid="account-card" class="gef-card p-4">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <gef-account-badge [account]="account" [showBank]="true" />
                  <p class="mt-1 text-caption text-gefinc-muted">
                    {{ labels[account.type] }}
                  </p>
                </div>
                <div class="flex flex-col items-end gap-1">
                  <span [class]="account.active ? 'text-gefinc-primary' : 'text-gefinc-muted'">
                    {{ account.active ? 'Ativa' : 'Inativa' }}
                  </span>
                </div>
              </div>
              <div class="mt-2 flex items-center justify-between gap-3 border-t border-gefinc-border pt-2">
                @if (hasBalance(account)) {
                  <p class="min-w-0" data-testid="account-balance">
                    <span class="block text-caption text-gefinc-muted">Saldo atual</span>
                    @if (balanceOf(account); as value) {
                      <gef-balance-value [value]="value" />
                    } @else {
                      <span class="text-gefinc-muted" data-testid="balance-pending">{{ balancesLoading() ? 'Carregando…' : '—' }}</span>
                    }
                    @if (excludedFromBalance(account)) {
                      <ng-container *ngTemplateOutlet="excludedTpl" />
                    }
                  </p>
                }
                @if (account.closingDay) {
                  <p class="min-w-0 text-caption text-gefinc-muted">Fecha dia {{ account.closingDay }} · vence dia {{ account.dueDay }}</p>
                }
                <div class="ml-auto shrink-0">
                  <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: account }" />
                </div>
              </div>
              @if (account.type === 'CREDIT_CARD' && account.creditLimit) {
                <div class="mt-2 border-t border-gefinc-border pt-2">
                  <gef-credit-limit-bar
                    [creditLimit]="account.creditLimit"
                    [usedLimit]="account.usedLimit"
                    [availableLimit]="account.availableLimit"
                  />
                </div>
              }
            </li>
          }
        </ul>
      } @else {
        <div class="overflow-x-auto">
          <table class="w-full text-left text-body-base">
            <thead class="bg-gefinc-surface text-caption uppercase text-gefinc-muted">
              <tr>
                <th class="px-3 py-3">Nome</th>
                <th class="px-3 py-3">Tipo</th>
                <th class="px-3 py-3 text-right">Saldo atual</th>
                <th class="px-3 py-3">Fechamento</th>
                <th class="px-3 py-3">Vencimento</th>
                <th class="px-3 py-3">Situação</th>
                <th class="px-3 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              @for (account of visible(); track account.id) {
                <tr class="border-t border-gefinc-border">
                  <td class="max-w-72 px-3 py-3"><gef-account-badge [account]="account" [showBank]="true" /></td>
                  <td class="whitespace-nowrap px-3 py-3">{{ labels[account.type] }}</td>
                  <td class="px-3 py-3 text-right" data-testid="account-balance">
                    @if (account.type === 'CREDIT_CARD' && account.creditLimit) {
                      <div class="ml-auto min-w-44 max-w-56 text-left">
                        <gef-credit-limit-bar
                          [creditLimit]="account.creditLimit"
                          [usedLimit]="account.usedLimit"
                          [availableLimit]="account.availableLimit"
                        />
                      </div>
                    } @else if (!hasBalance(account)) {
                      <span class="text-gefinc-muted">—</span>
                    } @else if (balanceOf(account); as value) {
                      <gef-balance-value [value]="value" />
                    } @else {
                      <span class="text-gefinc-muted" data-testid="balance-pending">{{ balancesLoading() ? 'Carregando…' : '—' }}</span>
                    }
                    @if (excludedFromBalance(account)) {
                      <ng-container *ngTemplateOutlet="excludedTpl" />
                    }
                  </td>
                  <td class="px-3 py-3">{{ account.closingDay ? 'dia ' + account.closingDay : '—' }}</td>
                  <td class="px-3 py-3">{{ account.dueDay ? 'dia ' + account.dueDay : '—' }}</td>
                  <td class="px-3 py-3" [class]="account.active ? 'text-gefinc-primary' : 'text-gefinc-muted'">{{ account.active ? 'Ativa' : 'Inativa' }}</td>
                  <td class="px-3 py-2"><div class="flex justify-end">
                    <ng-container *ngTemplateOutlet="actionsTpl; context: { $implicit: account }" />
                  </div></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      </div>
      <ng-template #excludedTpl>
        <span class="mt-0.5 flex items-center gap-1 whitespace-nowrap text-caption text-gefinc-muted" [class.justify-end]="!viewport.compact()" data-testid="excluded-from-balance">
          <gef-icon name="eye-off" [size]="14" />Fora do Saldo Geral
        </span>
      </ng-template>
      <ng-template #actionsTpl let-account>
        <gef-action-menu
          [label]="'Ações para ' + account.name"
          [heading]="account.name"
          [items]="menuItemsFor(account)"
          (selected)="onMenuAction(account, $event)"
        />
      </ng-template>
    </section>
    <gef-sheet [heading]="editing() ? 'Editar conta' : 'Nova conta'" [open]="formOpen()" (closed)="closeForm()">
      @if (formOpen()) {
        <gef-account-form
          [account]="editing()"
          [banks]="banks()"
          [resetToken]="formKey()"
          (saved)="onSaved()"
          (cancelled)="closeForm()"
          (newBankRequested)="newBank()"
        />
      }
    </gef-sheet>
    <gef-sheet heading="Nova transferência" [open]="transferOpen()" (closed)="closeTransfer()">
      @if (transferOpen()) {
        <gef-transfer-form [accounts]="accounts()" [initialFromId]="transferFrom()" [resetToken]="transferKey()" (saved)="onTransferred()" (cancelled)="closeTransfer()" />
      }
    </gef-sheet>
    <gef-confirm-dialog
      [open]="!!deleting()"
      [heading]="deleteBlocked() ? 'Conta não pode ser excluída' : 'Excluir conta'"
      [confirmLabel]="deleteLabel()"
      [busy]="deleteBusy()"
      [error]="deleteError()"
      [blocked]="deleteBlocked()"
      (confirmed)="confirmDelete()"
      (cancelled)="closeDelete()"
    >
      @if (deleting(); as pending) {
        <p>A conta "{{ pending.account.name }}" será excluída definitivamente. Esta ação não pode ser desfeita.</p>
      }
      @if (deleteBlocked() && deleting()?.account?.active) {
        <button type="button" gefConfirmExtra class="gef-btn-secondary min-h-11 whitespace-normal text-center" data-testid="confirm-inactivate" (click)="inactivateInstead(deleting()!.account)">Inativar conta</button>
      }
    </gef-confirm-dialog>
    <gef-sheet heading="Inativar conta com cartões" [open]="!!confirming()" (closed)="confirming.set(null)">
      @if (confirming(); as bank) {
        <p class="mb-2 text-body-base">
          {{ bank.name }} tem {{ cardsOf(bank).length === 1 ? 'um cartão vinculado' : cardsOf(bank).length + ' cartões vinculados' }}:
          <strong>{{ cardNames(bank) }}</strong>.
        </p>
        <p class="mb-4 text-body-base text-gefinc-muted">
          Os cartões continuam funcionando e o histórico é preservado, mas esta conta deixa de ser oferecida para novos cartões.
        </p>
        <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="confirming.set(null)">Voltar</button>
          <button type="button" class="gef-btn-danger sm:w-auto" (click)="confirmInactivate()">Inativar mesmo assim</button>
        </div>
      }
    </gef-sheet>
  `,
})
export class AccountsPage implements OnInit {
  private readonly api = inject(AccountsApi);
  private readonly balancesApi = inject(BalancesApi);
  private readonly notices = inject(NoticeService);
  private readonly reference = inject(ReferenceData);
  private readonly freshness = inject(DATA_FRESHNESS);
  protected readonly viewport = inject(Viewport);

  protected readonly labels = ACCOUNT_TYPE_LABELS;
  protected readonly accounts = signal<Account[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  /** O erro é falta de conexão (e não uma falha do servidor): a tela mostra o aviso de "Sem conexão". */
  protected readonly loadOffline = signal(false);
  /** De quando é a lista, se veio da cópia local do aparelho (`null`: do servidor). */
  protected readonly staleAt = signal<Date | null>(null);
  protected readonly message = signal<string | null>(null);
  /** Saldo atual por conta (id -> valor): carga e erro próprios, para não bloquear a lista de contas. */
  protected readonly balances = signal<Map<number, string> | null>(null);
  protected readonly balancesLoading = signal(true);
  protected readonly balancesError = signal<string | null>(null);
  protected readonly showInactive = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly editing = signal<Account | null>(null);
  protected readonly formKey = signal(0);
  protected readonly confirming = signal<Account | null>(null);
  protected readonly transferOpen = signal(false);
  /** Origem pré-selecionada do formulário de transferência (ação "Transferir" de uma conta). */
  protected readonly transferFrom = signal<number | null>(null);
  protected readonly transferKey = signal(0);
  /** Exclusão em confirmação: a conta e a prévia do que a impede (GET usage). */
  protected readonly deleting = signal<{ account: Account; usage: AccountUsage } | null>(null);
  protected readonly deleteBusy = signal(false);
  protected readonly deleteError = signal<string | null>(null);
  private readonly usageLoading = signal(false);
  protected readonly deleteBlocked = computed(() => {
    const pending = this.deleting();
    return pending && !pending.usage.canDelete ? blockedAccountMessage(pending.account.name, pending.usage) : null;
  });
  protected readonly deleteLabel = computed(() => `Excluir conta "${this.deleting()?.account.name ?? ''}"`);
  protected readonly holderFilter = signal<HolderType | 'ALL'>('ALL');
  protected readonly holderFilters: { value: HolderType | 'ALL'; label: string }[] = [
    { value: 'ALL', label: 'Todas' },
    { value: 'PF', label: HOLDER_LABELS.PF },
    { value: 'PJ', label: HOLDER_LABELS.PJ },
  ];

  /** Contas bancárias que um cartão pode usar. */
  protected readonly banks = computed(() => this.accounts().filter((a) => a.type === 'CHECKING'));
  /** Transferir exige ao menos duas contas bancárias ou de dinheiro ativas (cartão nunca participa). */
  protected readonly canTransferAny = computed(() => transferableAccounts(this.accounts()).length >= 2);
  /** O filtro PF/PJ só aparece quando há os dois tipos de titular (FR-004). */
  protected readonly showHolderFilter = computed(() => {
    const holders = new Set(this.accounts().map((a) => a.holderType).filter(Boolean));
    return holders.size > 1;
  });
  protected readonly visible = computed(() => {
    const filter = this.holderFilter();
    return filter === 'ALL' || !this.showHolderFilter()
      ? this.accounts()
      : this.accounts().filter((a) => a.holderType === filter);
  });

  constructor() {
    // Conflito de edição entre dispositivos: recarrega a lista com a versão mais recente.
    effect(() => {
      if (this.notices.staleVersionCount() > 0) {
        untracked(() => this.reloadAfterChange());
      }
    });
  }

  ngOnInit(): void {
    this.load();
  }

  protected hasBalance(account: Account): boolean {
    return holdsBalance(account);
  }

  protected excludedFromBalance(account: Account): boolean {
    return holdsBalance(account) && account.active && account.includeInBalance === false;
  }

  /**
   * Saldo da conta bancária ou de dinheiro; `null` enquanto não carregou ou se falhou. Conta inativa
   * com saldo zero não vem em `/balances` e vale `0.00`. Cartão e crediário não têm saldo.
   */
  protected balanceOf(account: Account): string | null {
    const map = this.balances();
    if (!holdsBalance(account) || map === null) {
      return null;
    }
    return map.get(account.id) ?? '0.00';
  }

  protected loadBalances(): void {
    this.balancesLoading.set(true);
    this.balancesError.set(null);
    this.balancesApi.get().subscribe({
      next: (data) => {
        this.balances.set(new Map(data.accounts.map((a) => [a.accountId, a.balance])));
        this.balancesLoading.set(false);
      },
      error: () => {
        this.balancesError.set('Não foi possível carregar os saldos das contas.');
        this.balancesLoading.set(false);
      },
    });
  }

  protected load(): void {
    this.loadBalances();
    this.loading.set(true);
    this.loadError.set(null);
    this.api.list(this.showInactive()).subscribe({
      next: (list) => {
        this.accounts.set(list);
        this.staleAt.set(this.freshness());
        this.loading.set(false);
      },
      error: (e: unknown) => {
        const problem = toProblem(e);
        this.loadError.set(messageFor(problem));
        this.loadOffline.set(isOfflineProblem(problem));
        this.loading.set(false);
      },
    });
  }

  /** A conta mudou: as listas compartilhadas (Metas e seletores) precisam acompanhar a desta tela. */
  private reloadAfterChange(): void {
    this.reference.refresh();
    this.load();
  }

  protected sync(date: Date): string {
    return formatSyncedAt(date);
  }

  protected toggleInactive(event: Event): void {
    this.showInactive.set((event.target as HTMLInputElement).checked);
    this.load();
  }

  protected startCreate(): void {
    this.editing.set(null);
    this.formKey.update((k) => k + 1);
    this.formOpen.set(true);
  }

  /** Atalho do formulário de cartão sem conta bancária: recomeça o formulário como conta bancária. */
  protected newBank(): void {
    this.startCreate();
  }

  protected startEdit(account: Account): void {
    this.editing.set(account);
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    this.formOpen.set(false);
    this.editing.set(null);
  }

  protected onSaved(): void {
    const created = !this.editing();
    this.closeForm();
    this.reloadAfterChange();
    this.notices.toast(created ? 'Conta cadastrada.' : 'Conta atualizada.');
  }

  /** A ação "Transferir" por conta só existe onde há com quem trocar saldo e a conta pode ser origem. */
  protected canTransferFrom(account: Account): boolean {
    return canTransfer(account) && this.canTransferAny();
  }

  protected menuItemsFor(account: Account): ActionMenuItem[] {
    const items: ActionMenuItem[] = [{ id: 'edit', label: 'Editar', icon: 'edit' }];
    if (this.canTransferFrom(account)) {
      items.push({ id: 'transfer', label: 'Transferir', icon: 'transfer' });
    }
    items.push({
      id: 'toggle',
      label: account.active ? 'Inativar' : 'Reativar',
      icon: account.active ? 'close' : 'undo',
    });
    items.push({ id: 'delete', label: 'Excluir', icon: 'trash', tone: 'danger' });
    return items;
  }

  protected onMenuAction(account: Account, actionId: string): void {
    switch (actionId) {
      case 'edit':
        this.startEdit(account);
        break;
      case 'transfer':
        this.startTransfer(account);
        break;
      case 'toggle':
        this.toggleActive(account);
        break;
      case 'delete':
        this.askDelete(account);
        break;
    }
  }

  protected startTransfer(from?: Account): void {
    this.transferFrom.set(from?.id ?? null);
    this.transferKey.update((k) => k + 1);
    this.transferOpen.set(true);
  }

  protected closeTransfer(): void {
    this.transferOpen.set(false);
    this.transferFrom.set(null);
  }

  /** Recarrega as contas e os saldos (a transferência muda o saldo das duas contas). */
  protected onTransferred(): void {
    this.closeTransfer();
    this.load();
    this.notices.toast('Transferência registrada.');
  }

  protected cardsOf(bank: Account): Account[] {
    return this.accounts().filter((a) => a.bankAccountId === bank.id);
  }

  protected cardNames(bank: Account): string {
    return this.cardsOf(bank)
      .map((c) => c.name)
      .join(', ');
  }

  protected toggleActive(account: Account): void {
    this.message.set(null);
    if (account.active && this.cardsOf(account).length > 0) {
      this.confirming.set(account);
      return;
    }
    this.sendActive(account);
  }

  protected confirmInactivate(): void {
    const bank = this.confirming();
    this.confirming.set(null);
    if (bank) {
      this.sendActive(bank);
    }
  }

  private sendActive(account: Account): void {
    this.api
      .update(account.id, {
        name: account.name,
        type: account.type,
        closingDay: account.closingDay,
        dueDay: account.dueDay,
        ...(account.type !== 'CREDIT_CARD' && account.holderType ? { holderType: account.holderType } : {}),
        ...(account.icon ? { icon: account.icon } : {}),
        ...(account.colorHex ? { colorHex: account.colorHex } : {}),
        ...(account.type === 'CREDIT_CARD' && account.bankAccountId ? { bankAccountId: account.bankAccountId } : {}),
        ...(account.type === 'CREDIT_CARD' && account.creditLimit ? { creditLimit: account.creditLimit } : {}),
        active: !account.active,
        version: account.version,
      })
      .subscribe({
        next: (updated) => {
          this.reloadAfterChange();
          this.notices.toast(account.active ? 'Conta inativada.' : 'Conta reativada.', {
            undo: () => this.sendActive({ ...account, active: !account.active, version: updated.version }),
          });
        },
        error: (e: unknown) => this.message.set(messageFor(toProblem(e))),
      });
  }

  /** Consulta o uso da conta e abre a confirmação: nada é excluído sem o usuário confirmar. */
  protected askDelete(account: Account): void {
    if (this.usageLoading()) {
      return;
    }
    this.message.set(null);
    this.usageLoading.set(true);
    this.api.usage(account.id).subscribe({
      next: (usage) => {
        this.usageLoading.set(false);
        this.deleteError.set(null);
        this.deleting.set({ account, usage });
      },
      error: (e: unknown) => {
        this.usageLoading.set(false);
        const problem = toProblem(e);
        if (problem.status === 404) {
          this.reloadAfterChange();
        }
        this.message.set(messageFor(problem));
      },
    });
  }

  protected closeDelete(): void {
    if (!this.deleteBusy()) {
      this.deleting.set(null);
      this.deleteError.set(null);
    }
  }

  protected inactivateInstead(account: Account): void {
    this.closeDelete();
    this.toggleActive(account);
  }

  protected confirmDelete(): void {
    const pending = this.deleting();
    if (!pending || this.deleteBusy() || this.deleteBlocked()) {
      return;
    }
    this.deleteBusy.set(true);
    this.deleteError.set(null);
    this.api.remove(pending.account.id).subscribe({
      next: () => {
        this.deleteBusy.set(false);
        this.deleting.set(null);
        this.reloadAfterChange();
        this.notices.toast('Conta excluída.');
      },
      error: (e: unknown) => {
        this.deleteBusy.set(false);
        const problem = toProblem(e);
        if (problem.status === 404) {
          this.deleting.set(null);
          this.reloadAfterChange();
          this.notices.toast('A conta já havia sido excluída.');
        } else if (problem.code === ERROR_CODES.accountInUse) {
          this.refreshUsage(pending.account, messageFor(problem));
        } else {
          this.deleteError.set(messageFor(problem));
        }
      },
    });
  }

  /** O servidor recusou: atualiza a prévia (mostra o bloqueio atual) e mantém o diálogo aberto. */
  private refreshUsage(account: Account, detail: string): void {
    this.api.usage(account.id).subscribe({
      next: (usage) => {
        this.deleting.set({ account, usage });
        this.deleteError.set(usage.canDelete ? detail : null);
      },
      error: () => this.deleteError.set(detail),
    });
  }
}
