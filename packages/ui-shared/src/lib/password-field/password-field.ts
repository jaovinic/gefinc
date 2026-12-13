import {
  AfterContentInit,
  Component,
  ElementRef,
  OnDestroy,
  inject,
  signal,
} from '@angular/core';
import { Icon } from '../icons/icon';

/**
 * Envolve um `<input type="password">` e acrescenta o botão de mostrar/ocultar a senha. O input continua sendo
 * de quem usa (rótulo, `formControlName`, `autocomplete`), então nada muda no formulário. A senha volta a ficar
 * oculta no envio, para o gerenciador de senhas do navegador reconhecer o campo.
 */
@Component({
  selector: 'gef-password-field',
  imports: [Icon],
  template: `
    <ng-content />
    <button
      type="button"
      class="gef-password-toggle"
      [attr.aria-label]="visible() ? 'Ocultar senha' : 'Mostrar senha'"
      [attr.aria-controls]="inputId()"
      (mousedown)="$event.preventDefault()"
      (click)="setVisible(!visible())"
    >
      <gef-icon [name]="visible() ? 'eye-off' : 'eye'" />
    </button>
  `,
  host: { class: 'gef-password-field' },
})
export class PasswordField implements AfterContentInit, OnDestroy {
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private form: HTMLFormElement | null = null;
  private readonly hide = () => this.setVisible(false);

  protected readonly visible = signal(false);
  protected readonly inputId = signal<string | null>(null);

  ngAfterContentInit(): void {
    const input = this.input();
    // Visível, o campo vira texto: o teclado do celular não pode corrigir nem capitalizar a senha.
    input?.setAttribute('autocapitalize', 'none');
    input?.setAttribute('autocorrect', 'off');
    input?.setAttribute('spellcheck', 'false');
    this.inputId.set(input?.id || null);
    this.form = this.host.closest('form');
    this.form?.addEventListener('submit', this.hide);
  }

  ngOnDestroy(): void {
    this.form?.removeEventListener('submit', this.hide);
  }

  protected setVisible(visible: boolean): void {
    const input = this.input();
    if (input) {
      input.type = visible ? 'text' : 'password';
      this.visible.set(visible);
    }
  }

  private input(): HTMLInputElement | null {
    return this.host.querySelector('input');
  }
}
