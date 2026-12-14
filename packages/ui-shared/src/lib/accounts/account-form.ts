import { Component, effect, inject, input, output, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ACCOUNT_TYPES, type Account, type AccountIcon, type AccountType, type HolderType } from '@gefinc/core-models';
import { fromCents, isValidMoney, toCents } from '@gefinc/utils';
import { AccountsApi, messageFor, toProblem } from '../api';
import { ColorSwatch } from '../color-swatch/color-swatch';
import { Icon } from '../icons/icon';
import { MoneyInput } from '../money-input/money-input';
import { NumberInput } from '../number-input/number-input';
import { Select, type SelectOption } from '../select/select';
import { ACCOUNT_COLORS, accountColor } from './account-colors';
import { holdsBalance } from './account-rules';
import { IconPicker } from './icon-picker';
import { AccountPicker } from './account-picker';

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  CHECKING: 'Conta bancária',
  CASH: 'Dinheiro',
  CREDIT_CARD: 'Cartão de crédito',
  STORE_CREDIT: 'Crediário',
};

export const HOLDER_LABELS: Record<HolderType, string> = {
  PF: 'Pessoa física',
  PJ: 'Pessoa jurídica',
};

/**
 * Regras por tipo: conta bancária exige o titular (PF ou PJ); cartão exige a conta bancária e os
 * dias de fechamento e vencimento (1 a 31) e herda o titular dela; dinheiro e crediário têm titular,
 * pré-marcado como pessoa física.
 */
function profile(group: AbstractControl): ValidationErrors | null {
  const type = group.get('type')?.value as AccountType;
  const errors: Record<string, boolean> = {};
  if (type === 'CHECKING' && !group.get('holderType')?.value) {
    errors['holderType'] = true;
  }
  if (type === 'CREDIT_CARD') {
    if (!group.get('bankAccountId')?.value) {
      errors['bankAccountId'] = true;
    }
    for (const field of ['closingDay', 'dueDay']) {
      const value = group.get(field)?.value as number | null;
      if (value === null || !Number.isInteger(value) || value < 1 || value > 31) {
        errors[field] = true;
      }
    }
    const creditLimit = group.get('creditLimit')?.value as string | null;
    if (creditLimit && (!isValidMoney(creditLimit) || toCents(creditLimit) <= 0n)) {
      errors['creditLimit'] = true;
    }
  }
  return Object.keys(errors).length > 0 ? errors : null;
}

type OpeningSign = 'POSITIVE' | 'NEGATIVE';

/**
 * O campo de valor só aceita algarismos (sem sinal): o saldo inicial vira valor absoluto no campo e
 * o sentido (positivo ou negativo) é escolhido à parte. Saldo zero ou ausente deixa o campo vazio.
 */
function openingToField(opening: string | undefined): { amount: string | null; sign: OpeningSign } {
  if (!opening || !isValidMoney(opening)) {
    return { amount: null, sign: 'POSITIVE' };
  }
  const cents = toCents(opening);
  if (cents === 0n) {
    return { amount: null, sign: 'POSITIVE' };
  }
  return cents < 0n ? { amount: fromCents(-cents), sign: 'NEGATIVE' } : { amount: fromCents(cents), sign: 'POSITIVE' };
}

@Component({
  selector: 'gef-account-form',
  host: { class: 'block' },
  imports: [ReactiveFormsModule, ColorSwatch, Icon, IconPicker, AccountPicker, MoneyInput, NumberInput, Select],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" class="space-y-4" novalidate>
      @if (error(); as message) {
        <p class="gef-alert-error" role="alert">{{ message }}</p>
      }
      <div class="grid gap-4 sm:grid-cols-2">
        <div>
          <gef-select label="Tipo" formControlName="type" [options]="typeOptions" />
        </div>
        <div>
          <label class="gef-label" for="name">Nome</label>
          <input id="name" class="gef-input" formControlName="name" maxlength="80" />
          @if (form.controls.name.touched && form.controls.name.invalid) {
            <p class="gef-field-error">Informe o nome.</p>
          }
          @if (serverErrors()['name']; as message) {
            <p class="gef-field-error">{{ message }}</p>
          }
        </div>

        @if (form.controls.type.value !== 'CREDIT_CARD') {
          <fieldset class="sm:col-span-2">
            <legend class="gef-label">Titular</legend>
            <div class="flex gap-2" data-field="holderType">
              @for (holder of holders; track holder) {
                <label class="gef-segment">
                  <input type="radio" formControlName="holderType" [value]="holder" [id]="'holder-' + holder" />
                  <span>{{ holderLabels[holder] }}</span>
                </label>
              }
            </div>
            @if (submitted() && form.errors?.['holderType']) {
              <p class="gef-field-error">Escolha pessoa física ou jurídica.</p>
            }
            @if (serverErrors()['holderType']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </fieldset>
        }

        @if (form.controls.type.value === 'CREDIT_CARD') {
          <div class="sm:col-span-2" data-field="bankAccountId">
            @if (banks().length === 0) {
              <p class="gef-alert-warning">Cadastre uma conta bancária antes de criar um cartão.</p>
              <button type="button" class="gef-btn-secondary mt-2" (click)="newBankRequested.emit()">Cadastrar conta bancária</button>
            } @else {
              <gef-account-picker label="Conta bancária" placeholder="Escolha a conta do cartão" formControlName="bankAccountId" [accounts]="banks()" />
              @if (account() && !account()!.bankAccountId) {
                <p class="mt-1 text-caption text-gefinc-warning">Este cartão ainda não tem conta: vincule a uma conta bancária.</p>
              }
            }
            @if (submitted() && form.errors?.['bankAccountId'] && banks().length > 0) {
              <p class="gef-field-error">Escolha a conta bancária do cartão.</p>
            }
            @if (serverErrors()['bankAccountId']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div>
            <label class="gef-label" for="closingDay">Dia de fechamento da fatura</label>
            <gef-number-input inputId="closingDay" [maxLength]="2" formControlName="closingDay" />
            @if (submitted() && form.errors?.['closingDay']) {
              <p class="gef-field-error">Informe um dia entre 1 e 31.</p>
            }
          </div>
          <div>
            <label class="gef-label" for="dueDay">Dia de vencimento da fatura</label>
            <gef-number-input inputId="dueDay" [maxLength]="2" formControlName="dueDay" />
            @if (submitted() && form.errors?.['dueDay']) {
              <p class="gef-field-error">Informe um dia entre 1 e 31.</p>
            }
          </div>
          <div class="sm:col-span-2" data-field="creditLimit">
            <gef-money-input label="Limite de crédito (opcional)" formControlName="creditLimit" />
            @if (submitted() && form.errors?.['creditLimit']) {
              <p class="gef-field-error">O limite deve ser maior que zero.</p>
            }
            @if (serverErrors()['creditLimit']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
        }

        @if (hasBalance()) {
          <div class="sm:col-span-2" data-field="openingBalance">
            <gef-money-input
              label="Saldo inicial (opcional)"
              [tone]="form.controls.openingBalance.value ? (negative() ? 'expense' : 'income') : 'neutral'"
              formControlName="openingBalance"
            />
            <fieldset class="mt-2">
              <legend class="sr-only">Sentido do saldo inicial</legend>
              <div class="flex gap-2" data-field="openingSign">
                <label class="gef-segment" data-kind="INCOME">
                  <input type="radio" formControlName="openingSign" value="POSITIVE" id="opening-POSITIVE" />
                  <gef-icon name="arrow-up" [size]="16" /><span>Positivo (tenho)</span>
                </label>
                <label class="gef-segment" data-kind="EXPENSE">
                  <input type="radio" formControlName="openingSign" value="NEGATIVE" id="opening-NEGATIVE" />
                  <gef-icon name="arrow-down" [size]="16" /><span>Negativo (devendo)</span>
                </label>
              </div>
            </fieldset>
            <p class="mt-1 text-caption text-gefinc-muted" data-testid="opening-help">
              {{
                negative()
                  ? 'A conta já começa devendo: este valor entra no saldo como negativo.'
                  : 'Quanto havia na conta antes de usar o app. Se ela já começa devendo, escolha Negativo.'
              }}
            </p>
            @if (serverErrors()['openingBalance']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
          <div class="sm:col-span-2" data-field="includeInBalance">
            <label class="gef-switch-row">
              <input id="includeInBalance" type="checkbox" class="gef-switch" formControlName="includeInBalance" />
              <span>Incluir no Saldo Geral</span>
            </label>
            <p class="mt-1 text-caption text-gefinc-muted" data-testid="include-in-balance-help">
              {{
                form.controls.includeInBalance.value
                  ? 'O saldo desta conta entra na soma do Saldo Geral e aparece no painel de saldos.'
                  : 'A conta continua ativa para lançamentos e transferências, mas seu saldo fica visível apenas na tela de Contas.'
              }}
            </p>
            @if (serverErrors()['includeInBalance']; as message) {
              <p class="gef-field-error">{{ message }}</p>
            }
          </div>
        }

        <div class="sm:col-span-2">
          <span class="gef-label" id="icon-label">Ícone</span>
          <gef-icon-picker label="Ícone" formControlName="icon" />
        </div>

        <div class="sm:col-span-2" data-field="colorHex">
          <span class="gef-label" aria-hidden="true">Cor da conta</span>
          <gef-color-swatch label="Cor da conta" formControlName="colorHex" [palette]="colors" defaultLabel="Usar a cor padrão" />
          @if (serverErrors()['colorHex']; as message) {
            <p class="gef-field-error">{{ message }}</p>
          }
        </div>

        @if (account()?.type === 'CREDIT_CARD') {
          <p class="text-caption text-gefinc-muted sm:col-span-2" data-testid="card-days-notice">
            Ao mudar os dias, só as ocorrências de lançamentos fixos pendentes e com vencimento futuro serão
            recalculadas; o restante permanece como está.
          </p>
        }
      </div>
      <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="cancelled.emit()">Cancelar</button>
        <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="busy()">Salvar</button>
      </div>
    </form>
  `,
})
export class AccountForm {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(AccountsApi);

  readonly account = input<Account | null>(null);
  /** Contas bancárias disponíveis para vincular a um cartão. */
  readonly banks = input<Account[]>([]);
  /** Muda para recomeçar o formulário do zero (ex.: atalho para cadastrar a conta bancária). */
  readonly resetToken = input(0);
  readonly saved = output<void>();
  readonly cancelled = output<void>();
  /** O usuário quer cadastrar uma conta bancária antes de criar o cartão. */
  readonly newBankRequested = output<void>();

  protected readonly typeOptions: SelectOption[] = ACCOUNT_TYPES.map((value) => ({ value, label: ACCOUNT_TYPE_LABELS[value] }));
  protected readonly holders: HolderType[] = ['PF', 'PJ'];
  protected readonly holderLabels = HOLDER_LABELS;
  protected readonly colors = ACCOUNT_COLORS;
  protected readonly form = this.fb.group(
    {
      name: this.fb.nonNullable.control('', [Validators.required, Validators.maxLength(80)]),
      type: this.fb.nonNullable.control<AccountType>('CHECKING'),
      holderType: this.fb.control<HolderType | null>(null),
      icon: this.fb.control<AccountIcon | null>(null),
      /** Cor do ícone (`#RRGGBB`); `null`: visual padrão do tipo. */
      colorHex: this.fb.control<string | null>(null),
      /** Valor absoluto do saldo inicial: o campo de valor (`gef-money-input`) não aceita sinal. */
      openingBalance: this.fb.control<string | null>(null),
      /** Sentido do saldo inicial: positivo ou negativo (conta que já começa devendo). */
      openingSign: this.fb.nonNullable.control<OpeningSign>('POSITIVE'),
      /** Se o saldo da conta soma no Saldo Geral (`GET /balances`). */
      includeInBalance: this.fb.nonNullable.control(true),
      bankAccountId: this.fb.control<number | null>(null),
      closingDay: this.fb.control<number | null>(null),
      dueDay: this.fb.control<number | null>(null),
      creditLimit: this.fb.control<string | null>(null),
    },
    { validators: profile },
  );
  protected readonly error = signal<string | null>(null);
  protected readonly serverErrors = signal<Record<string, string>>({});
  protected readonly busy = signal(false);
  /**
   * As regras por tipo (titular, conta do cartão, dias) só mostram erro depois de uma tentativa de salvar:
   * avisar assim que qualquer campo perde o foco faz o painel (centralizado) crescer no meio do clique e
   * o clique no seletor de conta se perde.
   */
  protected readonly submitted = signal(false);

  protected hasBalance(): boolean {
    return holdsBalance({ type: this.form.controls.type.value });
  }

  protected negative(): boolean {
    return this.form.controls.openingSign.value === 'NEGATIVE';
  }

  constructor() {
    effect(() => {
      const account = this.account();
      this.resetToken();
      const opening = openingToField(account?.openingBalance);
      this.submitted.set(false);
      this.form.reset({
        name: account?.name ?? '',
        type: account?.type ?? 'CHECKING',
        holderType: account && account.type !== 'CREDIT_CARD' ? (account.holderType ?? 'PF') : null,
        icon: account?.icon ?? null,
        colorHex: accountColor(account?.colorHex),
        openingBalance: opening.amount,
        openingSign: opening.sign,
        includeInBalance: account?.includeInBalance ?? true,
        bankAccountId: account?.bankAccountId ?? null,
        closingDay: account?.closingDay ?? null,
        dueDay: account?.dueDay ?? null,
        creditLimit: account?.creditLimit ?? null,
      });
      // O tipo não muda depois do cadastro.
      if (account) {
        this.form.controls.type.disable();
      } else {
        this.form.controls.type.enable();
      }
    });
    // Conta nova sem titular escolhido: dinheiro e crediário sugerem pessoa física; a bancária exige a escolha.
    this.form.controls.type.valueChanges.subscribe((type) => {
      const holder = this.form.controls.holderType;
      if (!this.account() && holder.pristine) {
        holder.setValue(type === 'CASH' || type === 'STORE_CREDIT' ? 'PF' : null);
      }
    });
    // Sugere o nome do cartão a partir do banco escolhido, sem sobrescrever o que o usuário digitou.
    this.form.controls.bankAccountId.valueChanges.subscribe((id) => {
      const bank = this.banks().find((b) => b.id === id);
      const name = this.form.controls.name;
      if (bank && !this.account() && this.form.controls.type.value === 'CREDIT_CARD' && !name.dirty) {
        name.setValue(`Cartão ${bank.name}`);
      }
    });
  }

  /** Saldo inicial com sinal, em string decimal; `0.00` nunca sai com sinal negativo. */
  private signedOpening(raw: { openingBalance: string | null; openingSign: OpeningSign }): string {
    const cents = raw.openingBalance ? toCents(raw.openingBalance) : 0n;
    return fromCents(raw.openingSign === 'NEGATIVE' && cents > 0n ? -cents : cents);
  }

  /**
   * Cartão nunca envia saldo inicial. Conta nova envia o valor informado (com o sentido escolhido);
   * conta existente só o reenvia quando o valor ou o sentido foram mexidos (campo esvaziado vale `0.00`).
   */
  private openingPart(raw: { type: AccountType; openingBalance: string | null; openingSign: OpeningSign }): { openingBalance?: string } {
    if (!holdsBalance(raw)) {
      return {};
    }
    if (!this.account()) {
      return raw.openingBalance ? { openingBalance: this.signedOpening(raw) } : {};
    }
    const touched = this.form.controls.openingBalance.dirty || this.form.controls.openingSign.dirty;
    return touched ? { openingBalance: this.signedOpening(raw) } : {};
  }

  /**
   * Cartão e crediário nunca enviam `includeInBalance`. Conta nova envia apenas quando `false`
   * (ausente vale `true` no servidor); conta existente só envia se o controle foi alterado.
   */
  private includeInBalancePart(raw: { type: AccountType; includeInBalance: boolean }): { includeInBalance?: boolean } {
    if (!holdsBalance(raw)) {
      return {};
    }
    const account = this.account();
    if (!account) {
      return raw.includeInBalance === false ? { includeInBalance: false } : {};
    }
    const changed =
      this.form.controls.includeInBalance.dirty || raw.includeInBalance !== (account.includeInBalance ?? true);
    return changed ? { includeInBalance: raw.includeInBalance } : {};
  }

  /**
   * Cor da conta no corpo. Escolhida: `#RRGGBB`. Sem cor: omitida (no `PUT`, ausente mantém a cor atual no servidor), exceto
   * quando a conta tinha cor e o usuário voltou ao padrão: aí vai `""`, o sinal explícito de "remover a cor".
   */
  private colorPart(colorHex: string | null): { colorHex?: string } {
    if (colorHex) {
      return { colorHex };
    }
    return accountColor(this.account()?.colorHex) ? { colorHex: '' } : {};
  }

  /**
   * Limite de crédito opcional do cartão. Em `PUT`, esvaziar o campo de um cartão que tinha limite
   * envia `null` explicitamente para removê-lo; nos demais tipos o campo nunca é enviado.
   */
  private creditLimitPart(raw: { type: AccountType; creditLimit: string | null }): { creditLimit?: string | null } {
    if (raw.type !== 'CREDIT_CARD') {
      return {};
    }
    if (raw.creditLimit) {
      return { creditLimit: raw.creditLimit };
    }
    return this.account()?.creditLimit ? { creditLimit: null } : {};
  }

  protected submit(): void {
    if (this.busy()) {
      return;
    }
    if (this.form.invalid) {
      this.submitted.set(true);
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    const body = {
      name: raw.name,
      type: raw.type,
      ...(raw.type !== 'CREDIT_CARD' && raw.holderType ? { holderType: raw.holderType } : {}),
      ...(raw.type === 'CREDIT_CARD'
        ? { closingDay: raw.closingDay ?? undefined, dueDay: raw.dueDay ?? undefined, bankAccountId: raw.bankAccountId ?? undefined }
        : {}),
      ...(raw.icon ? { icon: raw.icon } : {}),
      ...this.colorPart(raw.colorHex),
      ...this.openingPart(raw),
      ...this.includeInBalancePart(raw),
      ...this.creditLimitPart(raw),
    };
    const account = this.account();
    this.error.set(null);
    this.serverErrors.set({});
    this.busy.set(true);
    const request = account
      ? this.api.update(account.id, { ...body, active: account.active, version: account.version })
      : this.api.create(body);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.saved.emit();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const problem = toProblem(e);
        this.serverErrors.set(problem.fieldErrors);
        this.error.set(messageFor(problem));
      },
    });
  }
}
