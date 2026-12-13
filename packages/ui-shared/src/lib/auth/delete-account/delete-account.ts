import { Component, inject, input, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthApi, SessionService, messageFor, toProblem } from '../../api';
import { isoToBR } from '@gefinc/utils';
import { Icon } from '../../icons/icon';
import { ConfirmDialog } from '../../layout/confirm-dialog';
import { PasswordField } from '../../password-field/password-field';

/** Exclusão da conta: agenda o apagamento definitivo para 30 dias, com possibilidade de desistir. */
@Component({
  selector: 'gef-delete-account',
  host: { class: 'block' },
  imports: [ConfirmDialog, Icon, ReactiveFormsModule, PasswordField],
  template: `
    <section
      aria-labelledby="delete-title"
      [class]="embedded() ? 'gef-card space-y-4 border-gefinc-danger/40 p-4' : 'mx-auto max-w-lg space-y-4'"
    >
      @if (embedded()) {
        <div class="flex items-start gap-3">
          <gef-icon name="alert" [size]="20" class="mt-0.5 shrink-0 text-gefinc-danger" />
          <div class="space-y-1">
            <h2 id="delete-title" class="text-title-sm font-bold text-gefinc-danger">Excluir minha conta</h2>
            @if (!scheduledFor()) {
              <p class="text-caption text-gefinc-muted">{{ intro }}</p>
            }
          </div>
        </div>
      } @else {
        <h1 id="delete-title" class="text-title-lg font-bold text-gefinc-text">Excluir minha conta</h1>
      }
      @if (scheduledFor(); as date) {
        <p class="gef-alert-success" role="status">
          Exclusão agendada para {{ date }}. Até lá, entre novamente e cancele se mudar de ideia.
        </p>
        <button type="button" class="gef-btn-secondary" (click)="goToLogin()">Ir para o login</button>
      } @else {
        @if (!embedded()) {
          <p class="text-body-base text-gefinc-muted">{{ intro }}</p>
        }
        @if (error(); as message) {
          <p class="gef-alert-error" role="alert">{{ message }}</p>
        }
        <form [formGroup]="form" (ngSubmit)="submit()" class="space-y-4" novalidate>
          <div>
            <label class="gef-label" for="password">Confirme com a sua senha</label>
            <gef-password-field>
              <input id="password" class="gef-input" type="password" autocomplete="current-password" formControlName="password" />
            </gef-password-field>
            @if (form.controls.password.touched && form.controls.password.invalid) {
              <p class="gef-field-error">Informe a senha.</p>
            }
          </div>
          <div class="flex justify-end">
            <button type="submit" class="gef-btn-danger flex items-center justify-center gap-2 sm:w-auto" [disabled]="busy()">
              <gef-icon name="trash" [size]="16" />Excluir minha conta
            </button>
          </div>
        </form>
        <gef-confirm-dialog
          [open]="confirming()"
          heading="Excluir sua conta?"
          confirmLabel="Agendar exclusão"
          confirmIcon="trash"
          busyLabel="Agendando…"
          [busy]="busy()"
          (confirmed)="confirm()"
          (cancelled)="confirming.set(false)"
        >
          <p>Você será desconectado de todos os aparelhos e seus dados serão apagados definitivamente após 30 dias.</p>
          <p class="text-gefinc-muted">Até lá, basta entrar de novo para cancelar a exclusão.</p>
        </gef-confirm-dialog>
      }
    </section>
  `,
})
export class DeleteAccount {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(AuthApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  protected readonly intro =
    'Todos os seus dados serão apagados definitivamente após 30 dias. Durante esse prazo você pode cancelar ' +
    'a exclusão entrando com seu e-mail e senha. Ao confirmar, você será desconectado de todos os dispositivos.';

  /** Dentro de outra tela (ex.: Minha conta), o título vira subtítulo. */
  readonly embedded = input(false);

  protected readonly form = this.fb.nonNullable.group({ password: ['', Validators.required] });
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly scheduledFor = signal<string | null>(null);
  protected readonly confirming = signal(false);

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.error.set(null);
    this.confirming.set(true);
  }

  protected confirm(): void {
    this.busy.set(true);
    this.api.requestAccountDeletion(this.form.getRawValue().password).subscribe({
      next: ({ deletionDate }) => {
        this.session.endLocalSession();
        this.scheduledFor.set(isoToBR(deletionDate));
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.confirming.set(false);
        this.error.set(messageFor(toProblem(e)));
      },
    });
  }

  protected goToLogin(): void {
    void this.router.navigate(['/login']);
  }
}
