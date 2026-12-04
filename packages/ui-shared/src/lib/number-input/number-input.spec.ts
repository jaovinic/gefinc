import { Component, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TestBed } from '@angular/core/testing';
import { NumberInput } from './number-input';

@Component({
  imports: [NumberInput, ReactiveFormsModule],
  template: `
    <gef-number-input
      inputId="qty"
      inputTestId="qty-input"
      [maxLength]="maxLength"
      placeholder="Ex.: 12"
      inputClass="w-24"
      [ariaInvalid]="invalid()"
      [ariaDescribedBy]="invalid() ? 'qty-err' : null"
      [formControl]="control"
      (committed)="lastCommitted = $event"
    />
  `,
})
class Host {
  control = new FormControl<number | null>(null);
  maxLength: number | null = 3;
  invalid = signal(false);
  lastCommitted: number | null | undefined = undefined;
}

describe('NumberInput', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    return { fixture, host: fixture.componentInstance, input };
  }

  function type(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  it('renderiza input de texto com teclado numérico, sem type=number nem min/max nativos', () => {
    const { input } = setup();
    expect(input.type).toBe('text');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('min')).toBeNull();
    expect(input.getAttribute('max')).toBeNull();
    expect(input.id).toBe('qty');
    expect(input.getAttribute('data-testid')).toBe('qty-input');
    expect(input.classList.contains('gef-input')).toBe(true);
    expect(input.classList.contains('w-24')).toBe(true);
  });

  it('aceita somente dígitos, descarta ponto, sinal, letras e notação científica', () => {
    const { host, input } = setup();

    type(input, '1e2.5-a');
    expect(input.value).toBe('125');
    expect(host.control.value).toBe(125);

    type(input, 'abc-.e');
    expect(input.value).toBe('');
    expect(host.control.value).toBeNull();
  });

  it('respeita maxLength ao digitar', () => {
    const { host, input } = setup();

    type(input, '12345');
    expect(input.value).toBe('123');
    expect(host.control.value).toBe(123);
  });

  it('sincroniza writeValue, onTouched e setDisabledState com FormControl', () => {
    const { fixture, host, input } = setup();

    host.control.setValue(42);
    fixture.detectChanges();
    expect(input.value).toBe('42');

    host.control.setValue(null);
    fixture.detectChanges();
    expect(input.value).toBe('');

    expect(host.control.touched).toBe(false);
    input.dispatchEvent(new Event('blur'));
    expect(host.control.touched).toBe(true);

    host.control.disable();
    fixture.detectChanges();
    expect(input.disabled).toBe(true);

    host.control.enable();
    fixture.detectChanges();
    expect(input.disabled).toBe(false);
  });

  it('emite committed no evento change', () => {
    const { host, input } = setup();

    input.value = '78';
    input.dispatchEvent(new Event('change'));
    expect(host.lastCommitted).toBe(78);
    expect(host.control.value).toBe(78);

    input.value = '';
    input.dispatchEvent(new Event('change'));
    expect(host.lastCommitted).toBeNull();
  });

  it('propaga aria-invalid e aria-describedby', () => {
    const { fixture, host, input } = setup();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();

    host.invalid.set(true);
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('qty-err');
  });
});
