import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PasswordField } from './password-field';
import { PasswordLength, PasswordMatch } from './password-hints';

@Component({
  imports: [PasswordField],
  template: `
    <form (submit)="$event.preventDefault()">
      <gef-password-field
        ><input id="senha" type="password"
      /></gef-password-field>
    </form>
  `,
})
class Host {}

@Component({
  imports: [PasswordLength, PasswordMatch],
  template: `
    <gef-password-length [value]="password()" />
    <gef-password-match [value]="password()" [confirm]="confirm()" />
  `,
})
class HintsHost {
  readonly password = signal('');
  readonly confirm = signal('');
}

describe('gef-password-field', () => {
  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector('input') as HTMLInputElement;
    const button = el.querySelector('button') as HTMLButtonElement;
    const click = () => {
      button.click();
      fixture.detectChanges();
    };
    return { fixture, el, input, button, click };
  }

  it('começa oculta e o botão alterna entre mostrar e ocultar', () => {
    const { input, button, click } = render();
    expect(input.type).toBe('password');
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-label')).toBe('Mostrar senha');
    expect(button.getAttribute('aria-controls')).toBe('senha');

    click();
    expect(input.type).toBe('text');
    expect(button.getAttribute('aria-label')).toBe('Ocultar senha');

    click();
    expect(input.type).toBe('password');
  });

  it('visível, o teclado não corrige nem capitaliza', () => {
    const { input } = render();
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('spellcheck')).toBe('false');
  });

  it('volta a ocultar no envio do formulário', () => {
    const { fixture, el, input, click } = render();
    click();
    el.querySelector('form')?.dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    fixture.detectChanges();
    expect(input.type).toBe('password');
  });
});

describe('dicas de senha', () => {
  it('conta os caracteres e avisa quando atinge o mínimo e quando as senhas conferem', () => {
    const fixture = TestBed.createComponent(HintsHost);
    const el = fixture.nativeElement as HTMLElement;
    const host = fixture.componentInstance;
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="password-count"]')).toBeNull();

    host.password.set('abc1234');
    host.confirm.set('abc');
    fixture.detectChanges();
    expect(el.textContent).toContain('7/10');
    expect(el.textContent).not.toContain('As senhas conferem.');

    host.password.set('abc1234567');
    host.confirm.set('abc1234567');
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="password-count"]')).toBeNull();
    expect(el.textContent).toContain('As senhas conferem.');
  });
});
