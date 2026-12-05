import { Component, ElementRef, forwardRef, input, output, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * Campo numérico inteiro sem `<input type="number">` nativo (evita setas/scroll acidental,
 * notação científica `e`/`E`, sinais e comportamento divergente entre navegadores). Aceita apenas
 * algarismos decimais e entrega `number | null` ao formulário.
 */
@Component({
  selector: 'gef-number-input',
  host: { class: 'block' },
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => NumberInput), multi: true },
  ],
  template: `
    <input
      #field
      type="text"
      inputmode="numeric"
      autocomplete="off"
      [class]="inputClass() ? 'gef-input ' + inputClass() : 'gef-input'"
      [attr.id]="inputId() || null"
      [attr.data-testid]="inputTestId() || null"
      [attr.maxlength]="maxLength()"
      [attr.placeholder]="placeholder() || null"
      [attr.aria-invalid]="ariaInvalid() ? 'true' : null"
      [attr.aria-describedby]="ariaDescribedBy() || null"
      [value]="display()"
      [disabled]="disabled()"
      (input)="onInput(field)"
      (change)="onCommit(field)"
      (blur)="touched()"
    />
  `,
})
export class NumberInput implements ControlValueAccessor {
  readonly inputId = input<string | null>(null);
  readonly inputTestId = input<string | null>(null);
  readonly maxLength = input<number | null>(null);
  readonly placeholder = input('');
  readonly inputClass = input('');
  readonly ariaInvalid = input(false);
  readonly ariaDescribedBy = input<string | null>(null);

  /** Emitido no evento `change` do `<input>`, útil para filtros que consultam apenas ao confirmar. */
  readonly committed = output<number | null>();

  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected readonly display = signal('');
  protected readonly disabled = signal(false);

  private onChange: (value: number | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  protected onInput(field: HTMLInputElement): void {
    const { digits, parsed } = this.sanitize(field.value);
    field.value = digits;
    this.display.set(digits);
    this.onChange(parsed);
  }

  protected onCommit(field: HTMLInputElement): void {
    const { digits, parsed } = this.sanitize(field.value);
    if (digits !== this.display()) {
      field.value = digits;
      this.display.set(digits);
      this.onChange(parsed);
    }
    this.committed.emit(parsed);
  }

  protected touched(): void {
    this.onTouched();
  }

  writeValue(value: number | string | null | undefined): void {
    let next = '';
    if (typeof value === 'number') {
      next = Number.isInteger(value) && value >= 0 ? String(value) : '';
    } else if (typeof value === 'string') {
      next = this.sanitize(value).digits;
    }
    this.display.set(next);
    const el = this.field()?.nativeElement;
    if (el) {
      el.value = next;
    }
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }

  private sanitize(raw: string): { digits: string; parsed: number | null } {
    let digits = raw.replace(/\D/g, '');
    const max = this.maxLength();
    if (max !== null && max > 0) {
      digits = digits.slice(0, max);
    }
    return { digits, parsed: digits === '' ? null : Number(digits) };
  }
}
