import { Component, ElementRef, computed, effect, inject, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import type { Goal, GoalAutoContribution, GoalAutoContributionInput, GoalFrequency } from '@gefinc/core-models';
import { ERROR_CODES } from '@gefinc/core-models';
import { isoToBR } from '@gefinc/utils';
import { GoalsApi, ReferenceData, messageFor, toProblem, type ApiProblem } from '../api';
import { DateField } from '../date-field/date-field';
import { Icon } from '../icons/icon';
import { Sheet } from '../layout/sheet';
import { MoneyInput } from '../money-input/money-input';
import { Select, type SelectOption } from '../select/select';
import { FREQUENCY_OPTIONS } from './auto-contribution';
import { fieldFeedback } from './field-feedback';
import { serverTodayIso } from './server-today';

type AutoField = 'amount' | 'frequency' | 'startDate' | 'accountId' | 'active';

const FIELDS: readonly AutoField[] = ['amount', 'frequency', 'startDate', 'accountId', 'active'];

function positiveAmount(control: AbstractControl): ValidationErrors | null {
  const value = control.value as string | null;
  return !value || !/[1-9]/.test(value) ? { positive: true } : null;
}

/** Conta gravada que pode ser reenviada (inativa, só para salvar desligado). Removida, a pessoa escolhe outra. */
function reusableAccountId(auto: GoalAutoContribution | undefined): number | null {
  if (!auto || auto.status === 'ACCOUNT_REMOVED') {
    return null;
  }
  return auto.accountId ?? null;
}

/** Formulário do aporte automático de uma meta (criar e editar). Abre por `open(goal)`. */
@Component({
  selector: 'gef-auto-contribution-sheet',
  imports: [ReactiveFormsModule, DateField, Icon, MoneyInput, Select, Sheet],
  template: `
    <gef-sheet [open]="goal() !== null" [heading]="heading()" [dismissible]="!saving()" (closed)="close()">
      @if (goal()) {
        <form class="space-y-4" [formGroup]="form" (ngSubmit)="save()" novalidate>
          @if (alert(); as text) {
            <p class="gef-alert-error" role="alert">{{ text }}</p>
          }

          <p class="text-caption text-gefinc-muted">
            No dia marcado, o valor sai da conta e fica guardado na meta. Sem saldo, tentamos de hora em hora até o fim
            do dia; depois o aporte daquele dia é pulado, sem acumular. O valor-alvo não interrompe os aportes, e os
            resgates desta meta passam a ir para a conta escolhida.
          </p>

          <div data-field="amount">
            <gef-money-input label="Valor de cada aporte" formControlName="amount" />
            @if (fieldError('amount'); as text) {
              <p class="gef-field-error" role="alert" data-testid="auto-error-amount">{{ text }}</p>
            }
          </div>

          <div data-field="frequency">
            <gef-select
              label="Frequência"
              formControlName="frequency"
              [options]="frequencyOptions"
              [invalid]="!!fieldError('frequency')"
              [describedBy]="fieldError('frequency') ? 'auto-frequency-error' : ''"
            />
            @if (fieldError('frequency'); as text) {
              <p class="gef-field-error" id="auto-frequency-error" role="alert" data-testid="auto-error-frequency">{{ text }}</p>
            }
          </div>

          <div data-field="startDate">
            <gef-date-field
              inputId="auto-start-date"
              label="Início"
              formControlName="startDate"
              [min]="minStartDate()"
              [rangeMessage]="startDateMessage()"
              [currentDay]="today()"
              [invalid]="!!fieldError('startDate')"
              [describedBy]="fieldError('startDate') ? 'auto-start-date-error' : 'auto-start-date-hint'"
            />
            @if (fieldError('startDate'); as text) {
              <p class="gef-field-error" id="auto-start-date-error" role="alert" data-testid="auto-error-startDate">{{ text }}</p>
            }
            <p class="mt-1 text-caption text-gefinc-muted" id="auto-start-date-hint">
              Se hoje for dia de aporte, ele é tentado ao salvar (no máximo um por dia).
            </p>
          </div>

          <div data-field="accountId">
            <gef-select
              label="Aportar da conta"
              formControlName="accountId"
              [options]="accountOptions()"
              [invalid]="!!fieldError('accountId')"
              [describedBy]="fieldError('accountId') ? 'auto-account-error' : ''"
            />
            @if (fieldError('accountId'); as text) {
              <p class="gef-field-error" id="auto-account-error" role="alert" data-testid="auto-error-accountId">{{ text }}</p>
            }
            @if (usableAccounts().length === 0) {
              <p class="gef-alert-warning mt-2 flex items-start gap-2" role="note" data-testid="auto-no-accounts">
                <gef-icon class="mt-0.5 shrink-0" name="alert" [size]="18" />
                <span>Cadastre uma conta bancária ou em dinheiro ativa para ligar o aporte automático.</span>
              </p>
            }
          </div>

          <div data-field="active">
            <label class="gef-switch-row">
              <input type="checkbox" role="switch" class="gef-switch" formControlName="active" aria-describedby="auto-active-hint" />
              <span>Automático ligado</span>
            </label>
            <p class="mt-1 text-caption text-gefinc-muted" id="auto-active-hint">
              @if (savedAccountInactive()) {
                Desligado fica pausado, inclusive depois que a conta for reativada.
              } @else {
                Desligado fica pausado: nada é aportado e a conta continua sendo o destino dos resgates.
              }
            </p>
            @if (fieldError('active'); as text) {
              <p class="gef-field-error" role="alert" data-testid="auto-error-active">{{ text }}</p>
            }
          </div>

          <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" class="gef-btn-secondary w-full sm:w-auto" data-testid="auto-cancel" [disabled]="saving()" (click)="close()">
              Cancelar
            </button>
            <button type="submit" class="gef-btn-primary sm:w-auto" data-testid="auto-save" [disabled]="saving() || accountOptions().length === 0">
              {{ saving() ? 'Salvando…' : 'Salvar automático' }}
            </button>
          </div>
        </form>
      }
    </gef-sheet>
  `,
})
export class AutoContributionSheet {
  private readonly api = inject(GoalsApi);
  private readonly refs = inject(ReferenceData);
  private readonly fb = inject(FormBuilder);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Meta com a agenda gravada, como o servidor devolveu. */
  readonly saved = output<Goal>();
  /** A agenda mudou em outro lugar: a lista precisa ser recarregada. */
  readonly stale = output<void>();
  /** A meta ou a conta não existe mais (excluída em outro lugar). */
  readonly gone = output<ApiProblem>();
  /** A conta foi recusada por estar inativa: contas e metas precisam ser recarregadas. */
  readonly accountUnavailable = output<void>();

  protected readonly goal = signal<Goal | null>(null);
  protected readonly saving = signal(false);
  protected readonly alert = signal<string | null>(null);
  private readonly serverErrors = signal<Record<string, string>>({});

  protected readonly frequencyOptions: SelectOption[] = FREQUENCY_OPTIONS;
  protected readonly usableAccounts = computed<SelectOption[]>(() =>
    this.refs
      .accounts()
      .filter((a) => a.active && (a.type === 'CHECKING' || a.type === 'CASH'))
      .map((a) => ({
        value: String(a.id),
        label: `${a.name} · ${a.holderType}${a.includeInBalance ? '' : ' (Fora do Saldo Geral)'}`,
      })),
  );
  /** A conta gravada está inativa, pela situação da meta ou pela lista de contas recarregada. */
  protected readonly savedAccountInactive = computed(() => {
    const auto = this.goal()?.autoContribution;
    const saved = reusableAccountId(auto);
    if (saved === null) {
      return false;
    }
    return auto?.status === 'ACCOUNT_INACTIVE' || this.refs.accounts().some((a) => a.id === saved && !a.active);
  });
  /** A conta gravada aparece pelo nome mesmo que a lista local não a tenha ou que ela esteja inativa. */
  protected readonly accountOptions = computed<SelectOption[]>(() => {
    const options = this.usableAccounts();
    const auto = this.goal()?.autoContribution;
    const saved = reusableAccountId(auto);
    if (saved === null) {
      return options;
    }
    const value = String(saved);
    const inactive = this.savedAccountInactive();
    if (!inactive && options.some((o) => o.value === value)) {
      return options;
    }
    const name = auto?.accountName ?? 'Conta do aporte automático';
    return [...options.filter((o) => o.value !== value), { value, label: inactive ? `${name} (inativa)` : name }];
  });
  protected readonly heading = computed(() => {
    const goal = this.goal();
    return goal ? `Aporte automático: ${goal.name}` : 'Aporte automático';
  });
  /** O início já gravado pode ser passado e continua aceito: o mínimo do campo recua até ele. */
  protected readonly minStartDate = computed(() => {
    const saved = this.goal()?.autoContribution?.startDate;
    const today = serverTodayIso();
    return saved && saved < today ? saved : today;
  });
  protected readonly startDateMessage = computed(() => {
    const saved = this.goal()?.autoContribution?.startDate;
    return `Escolha hoje ou uma data futura${saved ? ` (ou mantenha ${isoToBR(saved)})` : ''}.`;
  });
  protected readonly today = () => serverTodayIso();

  protected readonly form = this.fb.nonNullable.group({
    amount: ['', [positiveAmount]],
    frequency: ['MONTHLY', [Validators.required]],
    startDate: ['', [Validators.required, (control: AbstractControl) => this.pastStartDate(control)]],
    accountId: ['', [Validators.required, (control: AbstractControl) => this.inactiveAccount(control)]],
    active: [true],
  });

  constructor() {
    // O motivo dado pelo servidor vale para o valor enviado: ao editar o campo, ele sai da tela.
    for (const [field, control] of Object.entries<AbstractControl>(this.form.controls)) {
      control.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.clearServerError(field));
    }
    // Ligar exige conta ativa e pausar não: a conta é revalidada quando a chave muda.
    this.form.controls.active.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.form.controls.accountId.updateValueAndValidity());
    effect(() => {
      const options = this.accountOptions();
      untracked(() => this.syncAccountChoice(options));
    });
  }

  open(goal: Goal): void {
    const auto = goal.autoContribution;
    this.goal.set(goal);
    this.alert.set(null);
    this.serverErrors.set({});
    const accountId = reusableAccountId(auto);
    this.form.reset({
      amount: auto?.amount ?? '',
      frequency: auto?.frequency ?? 'MONTHLY',
      startDate: auto?.startDate ?? serverTodayIso(),
      accountId: accountId === null ? '' : String(accountId),
      active: auto?.active ?? true,
    });
    this.form.controls.accountId.updateValueAndValidity();
  }

  protected close(): void {
    if (!this.saving()) {
      this.goal.set(null);
    }
  }

  protected fieldError(field: AutoField): string | null {
    const server = this.serverErrors()[field];
    if (server) {
      return server;
    }
    const control = this.form.controls[field];
    // Aparece já na abertura: é o motivo de o formulário não poder ser enviado ligado.
    if (field === 'accountId' && control.errors?.['inactive']) {
      return 'Esta conta está inativa. Para salvar, desligue o automático, reative a conta ou escolha outra.';
    }
    if (field === 'startDate') {
      if (control.errors?.['past']) {
        return this.startDateMessage();
      }
      // Texto inválido ou fora do período: a mensagem é a do próprio campo de data.
      return control.touched && control.errors?.['required'] && !control.errors['date']
        ? 'Informe a data de início.'
        : null;
    }
    if (!control.touched || control.valid) {
      return null;
    }
    if (field === 'amount') {
      return 'Informe um valor maior que zero.';
    }
    return field === 'accountId' ? 'Escolha a conta.' : null;
  }

  protected save(): void {
    const goal = this.goal();
    if (!goal || this.saving()) {
      return;
    }
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }
    this.saving.set(true);
    this.alert.set(null);
    this.serverErrors.set({});
    const v = this.form.getRawValue();
    const input: GoalAutoContributionInput = {
      accountId: Number(v.accountId),
      amount: v.amount,
      frequency: v.frequency as GoalFrequency,
      startDate: v.startDate,
      active: v.active,
      ...(goal.autoContribution ? { version: goal.autoContribution.version } : {}),
    };
    this.api.saveAutoContribution(goal.id, input).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.close();
        this.saved.emit(updated);
      },
      error: (err) => {
        this.saving.set(false);
        const problem = toProblem(err);
        if (problem.code === ERROR_CODES.staleVersion) {
          this.close();
          this.stale.emit();
          return;
        }
        if (problem.status === 404) {
          this.close();
          this.gone.emit(problem);
          return;
        }
        if (problem.code === ERROR_CODES.accountInactive) {
          const text = messageFor(problem);
          this.serverErrors.set({ accountId: text });
          this.alert.set(text);
          this.focusFirstInvalid();
          this.accountUnavailable.emit();
          return;
        }
        const feedback = fieldFeedback(problem, FIELDS);
        this.serverErrors.set(feedback.fields);
        this.alert.set(feedback.message);
        this.focusFirstInvalid();
      },
    });
  }

  /** Leva o foco ao primeiro campo, na ordem da tela, com erro daqui ou do servidor. */
  private focusFirstInvalid(): void {
    const server = this.serverErrors();
    const field = FIELDS.find((f) => this.form.controls[f].invalid || f in server);
    if (field) {
      const selector = `[data-field="${field}"] input, [data-field="${field}"] button`;
      this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
    }
  }

  /** Uma conta escolhida que deixou de ser oferecida sai da escolha, sem apagar o motivo dado pelo servidor. */
  private syncAccountChoice(options: readonly SelectOption[]): void {
    if (!this.goal()) {
      return;
    }
    const account = this.form.controls.accountId;
    if (account.value && !options.some((o) => o.value === account.value)) {
      account.setValue('', { emitEvent: false });
    } else {
      account.updateValueAndValidity({ emitEvent: false });
    }
  }

  private inactiveAccount(control: AbstractControl): ValidationErrors | null {
    const saved = reusableAccountId(this.goal()?.autoContribution);
    const turningOn = control.parent?.get('active')?.value === true;
    return turningOn && control.value === String(saved) && this.savedAccountInactive() ? { inactive: true } : null;
  }

  private pastStartDate(control: AbstractControl): ValidationErrors | null {
    const value = control.value as string;
    const unchanged = value === this.goal()?.autoContribution?.startDate;
    return value && value < serverTodayIso() && !unchanged ? { past: true } : null;
  }

  private clearServerError(field: string): void {
    const errors = this.serverErrors();
    if (!(field in errors)) {
      return;
    }
    const rest = Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field));
    this.serverErrors.set(rest);
    if (Object.keys(rest).length === 0) {
      this.alert.set(null);
    }
  }
}
