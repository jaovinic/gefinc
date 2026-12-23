import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import type {
  AnticipateInstallmentsRequest,
  Money,
  Transaction,
  TransactionGroupDetail,
} from '@gefinc/core-models';
import {
  calculateAnticipation,
  currentMonth,
  formatBRL,
  fromCents,
  isoToBR,
  sumMoney,
  toCents,
  todayIso,
} from '@gefinc/utils';
import { TransactionsApi, messageFor, toProblem } from '../api';
import { DateField } from '../date-field/date-field';
import { Icon } from '../icons/icon';
import { MoneyInput } from '../money-input/money-input';
import { MonthPicker } from '../month-picker/month-picker';
import { ErrorView, LoadingView } from '../state-views/state-views';

type DiscountMode = 'discount' | 'final';

/**
 * Painel para antecipação de parcelas futuras pendentes (cartão de crédito e crediário),
 * com opção de informar desconto obtido ou valor final cobrado e prévia em tempo real.
 */
@Component({
  selector: 'gef-anticipate-panel',
  host: { class: 'block' },
  imports: [DateField, ErrorView, FormsModule, Icon, LoadingView, MoneyInput, MonthPicker],
  template: `
    <div class="space-y-4">
      <div>
        <h2 class="text-title-sm font-bold">Antecipar parcelas</h2>
        <p class="text-caption text-gefinc-muted">
          <strong>{{ tx().description }}</strong>
        </p>
      </div>

      @if (loading()) {
        <gef-loading message="Carregando parcelas…" />
      } @else if (loadError(); as err) {
        <gef-error [message]="err" (retry)="load()" />
      } @else {
        <div>
          @if (accountType() === 'CREDIT_CARD') {
            <p class="gef-label">Fatura de destino</p>
            <gef-month-picker [value]="targetMonth()" (valueChange)="onTargetMonthChange($event)" />
          } @else {
            <gef-date-field
              inputId="anticipateTargetDueDate"
              label="Novo vencimento"
              [ngModel]="targetDueDate()"
              (ngModelChange)="onTargetDateChange($event)"
            />
          }
        </div>

        @if (eligible().length === 0) {
          <p class="rounded-lg border border-gefinc-border bg-(--glass-bg) p-3 text-body-base text-gefinc-muted">
            @if (accountType() === 'CREDIT_CARD') {
              Não há parcelas futuras pendentes após a fatura selecionada. Escolha um mês anterior para antecipar.
            } @else {
              Não há parcelas futuras pendentes após a data selecionada. Escolha uma data anterior para antecipar.
            }
          </p>
        } @else {
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="gef-label !mb-0">Parcelas para antecipar</p>
              <div class="flex gap-2">
                <button
                  type="button"
                  class="text-caption font-semibold text-gefinc-primary hover:underline"
                  (click)="selectAll()"
                >
                  Selecionar todas
                </button>
                <span class="text-caption text-gefinc-muted" aria-hidden="true">·</span>
                <button
                  type="button"
                  class="text-caption font-semibold text-gefinc-muted hover:underline"
                  (click)="clearSelection()"
                >
                  Limpar
                </button>
              </div>
            </div>

            <ul class="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-gefinc-border p-2">
              @for (item of eligible(); track item.id) {
                <li>
                  <label class="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-gefinc-surface/60">
                    <span class="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        class="h-4 w-4 accent-gefinc-primary"
                        [checked]="isSelected(item.id)"
                        (change)="toggle(item.id)"
                      />
                      <span class="text-body-base">
                        Parcela {{ item.installmentNumber }}/{{ item.totalInstallments }}
                        <span class="block text-caption text-gefinc-muted">Vencimento {{ br(item.dueDate) }}</span>
                      </span>
                    </span>
                    <span class="financial-value text-body-base font-semibold">{{ money(item.amount) }}</span>
                  </label>
                </li>
              }
            </ul>
          </div>

          <div class="space-y-2">
            <p class="gef-label !mb-0">Como informar o desconto</p>
            <div class="gef-seg-track" role="group" aria-label="Forma de informar o desconto">
              <button
                type="button"
                class="gef-seg-btn px-2 text-center leading-tight"
                [attr.aria-pressed]="discountMode() === 'discount'"
                (click)="setDiscountMode('discount')"
              >
                @if (discountMode() === 'discount') {
                  <gef-icon name="check" [size]="16" />
                }
                Desconto obtido
              </button>
              <button
                type="button"
                class="gef-seg-btn px-2 text-center leading-tight"
                [attr.aria-pressed]="discountMode() === 'final'"
                (click)="setDiscountMode('final')"
              >
                @if (discountMode() === 'final') {
                  <gef-icon name="check" [size]="16" />
                }
                Valor final cobrado
              </button>
            </div>

            <gef-money-input
              [label]="discountMode() === 'discount' ? 'Desconto obtido (opcional)' : 'Valor final cobrado'"
              [ngModel]="inputAmount()"
              (ngModelChange)="onAmountInput($event)"
            />
          </div>

          @if (validationError(); as err) {
            <p class="gef-field-error" role="alert">{{ err }}</p>
          }

          @if (preview(); as calc) {
            <section
              class="rounded-lg border border-gefinc-border bg-(--glass-bg) p-3 space-y-1.5"
              aria-live="polite"
              data-testid="anticipation-preview"
            >
              <p class="text-caption font-semibold text-gefinc-muted">
                Prévia ({{ selectedTransactions().length }} {{ selectedTransactions().length === 1 ? 'parcela' : 'parcelas' }})
              </p>
              <div class="flex items-center justify-between text-body-base">
                <span class="text-gefinc-muted">Total original</span>
                <span class="financial-value font-semibold">{{ money(calc.originalTotal) }}</span>
              </div>
              <div class="flex items-center justify-between text-body-base">
                <span class="text-gefinc-muted">Desconto</span>
                <span class="financial-value font-semibold text-gefinc-primary">
                  − {{ money(calc.discountAmount) }}
                  @if (calc.discountPercent > 0) {
                    ({{ calc.discountPercent.toFixed(2).replace('.', ',') }}%)
                  }
                </span>
              </div>
              <div class="flex items-center justify-between border-t border-gefinc-border pt-1.5 text-body-base">
                <span class="font-semibold">Valor final</span>
                <span class="financial-value text-title-sm font-bold">{{ money(calc.netTotal) }}</span>
              </div>
            </section>
          }
        }

        @if (submitError(); as err) {
          <p class="gef-alert-error" role="alert">{{ err }}</p>
        }

        <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            class="gef-btn-secondary w-full sm:w-auto"
            [disabled]="acting()"
            (click)="cancelled.emit()"
          >
            Cancelar
          </button>
          <button
            type="button"
            class="gef-btn-primary w-full sm:w-auto"
            [disabled]="acting() || selectedIds().length === 0 || !!validationError()"
            (click)="confirm()"
          >
            {{ acting() ? 'Antecipando…' : 'Confirmar antecipação' }}
          </button>
        </div>
      }
    </div>
  `,
})
export class AnticipatePanel {
  private readonly api = inject(TransactionsApi);
  private readonly destroyRef = inject(DestroyRef);

  readonly tx = input.required<Transaction>();
  readonly accountType = input.required<'CREDIT_CARD' | 'STORE_CREDIT'>();
  readonly anticipated = output<TransactionGroupDetail>();
  readonly cancelled = output<void>();

  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly submitError = signal<string | null>(null);
  protected readonly acting = signal(false);
  protected readonly group = signal<TransactionGroupDetail | null>(null);

  protected readonly targetMonth = signal<string>(currentMonth());
  protected readonly targetDueDate = signal<string>(todayIso());
  protected readonly selectedIds = signal<number[]>([]);
  protected readonly discountMode = signal<DiscountMode>('discount');
  protected readonly inputAmount = signal<string | null>(null);

  protected readonly eligible = computed<Transaction[]>(() => {
    const g = this.group();
    if (!g) {
      return [];
    }
    const card = this.accountType() === 'CREDIT_CARD';
    const month = this.targetMonth();
    const dueDate = this.targetDueDate();
    return g.transactions
      .filter((item) => {
        if (item.status !== 'PENDING' || item.settledByInvoicePayment) {
          return false;
        }
        return card ? item.dueDate.slice(0, 7) > month : dueDate !== '' && item.dueDate > dueDate;
      })
      .sort((a, b) => a.installmentNumber - b.installmentNumber);
  });

  protected readonly selectedTransactions = computed<Transaction[]>(() => {
    const ids = new Set(this.selectedIds());
    return this.eligible().filter((item) => ids.has(item.id));
  });

  protected readonly originalTotal = computed<Money | null>(() => {
    const selected = this.selectedTransactions();
    return selected.length > 0 ? sumMoney(selected.map((t) => t.amount)) : null;
  });

  protected readonly resolvedDiscount = computed<{ discount: Money | null; error: string | null }>(() => {
    const selected = this.selectedTransactions();
    const total = this.originalTotal();
    if (selected.length === 0 || !total) {
      return { discount: null, error: null };
    }
    const totalCents = toCents(total);
    const minTotalCents = BigInt(selected.length);
    const maxDiscountCents = totalCents - minTotalCents;
    const raw = this.inputAmount();

    if (this.discountMode() === 'discount') {
      if (!raw) {
        return { discount: '0.00', error: null };
      }
      const discountCents = toCents(raw);
      if (discountCents > maxDiscountCents) {
        return {
          discount: null,
          error: `O desconto máximo permitido é ${formatBRL(fromCents(maxDiscountCents))} (mínimo de R$ 0,01 por parcela).`,
        };
      }
      return { discount: raw, error: null };
    }

    // Modo 'final': usuário informa o valor final cobrado
    if (!raw) {
      return { discount: '0.00', error: null };
    }
    const finalCents = toCents(raw);
    if (finalCents > totalCents) {
      return {
        discount: null,
        error: `O valor final não pode ser maior que o total original (${formatBRL(total)}).`,
      };
    }
    if (finalCents < minTotalCents) {
      return {
        discount: null,
        error: `O valor final mínimo é ${formatBRL(fromCents(minTotalCents))} (R$ 0,01 por parcela).`,
      };
    }
    return { discount: fromCents(totalCents - finalCents), error: null };
  });

  protected readonly validationError = computed<string | null>(() => {
    if (this.accountType() === 'STORE_CREDIT' && !this.targetDueDate()) {
      return 'Informe a data de vencimento de destino.';
    }
    return this.resolvedDiscount().error;
  });

  protected readonly preview = computed(() => {
    const selected = this.selectedTransactions();
    const { discount, error } = this.resolvedDiscount();
    if (selected.length === 0 || !discount || error) {
      return null;
    }
    try {
      return calculateAnticipation(
        selected.map((t) => t.amount),
        discount,
      );
    } catch {
      return null;
    }
  });

  constructor() {
    effect(() => {
      const id = this.tx().groupId;
      untracked(() => this.load(id));
    });
  }

  protected load(groupId = this.tx().groupId): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.submitError.set(null);
    this.selectedIds.set([]);
    this.api
      .getGroup(groupId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.group.set(detail);
          this.loading.set(false);
        },
        error: (err) => {
          this.loadError.set(messageFor(toProblem(err)));
          this.loading.set(false);
        },
      });
  }

  protected onTargetMonthChange(month: string): void {
    this.targetMonth.set(month);
    this.pruneSelection();
    this.submitError.set(null);
  }

  protected onTargetDateChange(date: string): void {
    this.targetDueDate.set(date);
    this.pruneSelection();
    this.submitError.set(null);
  }

  protected isSelected(id: number): boolean {
    return this.selectedIds().includes(id);
  }

  protected toggle(id: number): void {
    const current = this.selectedIds();
    this.selectedIds.set(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
    this.submitError.set(null);
  }

  protected selectAll(): void {
    this.selectedIds.set(this.eligible().map((t) => t.id));
    this.submitError.set(null);
  }

  protected clearSelection(): void {
    this.selectedIds.set([]);
    this.submitError.set(null);
  }

  protected setDiscountMode(mode: DiscountMode): void {
    if (this.discountMode() === mode) {
      return;
    }
    this.discountMode.set(mode);
    this.inputAmount.set(null);
    this.submitError.set(null);
  }

  protected onAmountInput(value: string | null): void {
    this.inputAmount.set(value);
    this.submitError.set(null);
  }

  protected confirm(): void {
    const selected = this.selectedTransactions();
    const { discount, error } = this.resolvedDiscount();
    if (this.acting() || selected.length === 0 || error || !discount) {
      return;
    }
    const body: AnticipateInstallmentsRequest = {
      transactionIds: selected.map((t) => t.id),
      ...(this.accountType() === 'CREDIT_CARD'
        ? { targetReferenceMonth: this.targetMonth() }
        : { targetDueDate: this.targetDueDate() }),
      ...(toCents(discount) > 0n ? { discountAmount: discount } : {}),
    };
    this.acting.set(true);
    this.submitError.set(null);
    this.api
      .anticipateGroup(this.tx().groupId, body)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.acting.set(false);
          this.anticipated.emit(updated);
        },
        error: (err) => {
          this.acting.set(false);
          this.submitError.set(messageFor(toProblem(err)));
        },
      });
  }

  private pruneSelection(): void {
    const valid = new Set(this.eligible().map((t) => t.id));
    this.selectedIds.set(this.selectedIds().filter((id) => valid.has(id)));
  }

  protected money(value: Money): string {
    return formatBRL(value);
  }

  protected br(iso: string): string {
    return isoToBR(iso);
  }
}
