import { Component, computed, input } from '@angular/core';
import { PASSWORD_MIN_LENGTH } from '@gefinc/utils';
import { Icon } from '../icons/icon';

/** Regra de tamanho da senha nova, com a contagem ao vivo para a pessoa saber quanto falta. */
@Component({
  selector: 'gef-password-length',
  imports: [Icon],
  template: `
    <p
      class="mt-1 flex items-center justify-between gap-2 text-caption"
      [class]="met() ? 'text-gefinc-primary' : 'text-gefinc-muted'"
    >
      <span class="inline-flex items-center gap-1">
        @if (met()) {
          <gef-icon name="check" [size]="14" />
        }
        Mínimo de {{ min }} caracteres.
      </span>
      @if (length() > 0 && !met()) {
        <span class="tabular-nums" data-testid="password-count"
          >{{ length() }}/{{ min }}</span
        >
      }
    </p>
  `,
  host: { class: 'block' },
})
export class PasswordLength {
  readonly value = input.required<string>();
  protected readonly min = PASSWORD_MIN_LENGTH;
  /** Conta caracteres como a política do servidor (um emoji vale um). */
  protected readonly length = computed(() => [...this.value()].length);
  protected readonly met = computed(() => this.length() >= this.min);
}

/** Confirmação positiva assim que as duas senhas ficam iguais (o erro de diferença continua no formulário). */
@Component({
  selector: 'gef-password-match',
  imports: [Icon],
  template: `
    <p class="text-caption text-gefinc-primary" aria-live="polite">
      @if (confirm() && confirm() === value()) {
        <span class="mt-1 inline-flex items-center gap-1"
          ><gef-icon name="check" [size]="14" />As senhas conferem.</span
        >
      }
    </p>
  `,
  host: { class: 'block' },
})
export class PasswordMatch {
  readonly value = input.required<string>();
  readonly confirm = input.required<string>();
}
