import { TestBed } from '@angular/core/testing';
import { CreditLimitBar } from './credit-limit-bar';

describe('CreditLimitBar', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [CreditLimitBar] });
  });

  it('não renderiza quando não há limite configurado', () => {
    const fixture = TestBed.createComponent(CreditLimitBar);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="credit-limit-bar"]')).toBeNull();
  });

  it('exibe utilizado / total, disponível e barra acessível no estado OK e WARNING', () => {
    const fixture = TestBed.createComponent(CreditLimitBar);
    fixture.componentRef.setInput('creditLimit', '2000.00');
    fixture.componentRef.setInput('usedLimit', '800.00');
    fixture.componentRef.setInput('availableLimit', '1200.00');
    fixture.detectChanges();

    const bar = fixture.nativeElement.querySelector('[data-testid="credit-limit-bar"]') as HTMLElement;
    expect(bar.getAttribute('data-status')).toBe('OK');
    expect(bar.textContent).toContain('R$ 800,00');
    expect(bar.textContent).toContain('R$ 2.000,00');
    expect(bar.textContent).toContain('Disponível');
    expect(bar.textContent).toContain('R$ 1.200,00');
    expect(bar.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40');

    fixture.componentRef.setInput('usedLimit', '1700.00');
    fixture.componentRef.setInput('availableLimit', '300.00');
    fixture.detectChanges();
    expect(bar.getAttribute('data-status')).toBe('WARNING');
    expect(bar.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('85');
  });

  it('limita a barra em 100% e exibe "Excedido em" quando o limite é ultrapassado', () => {
    const fixture = TestBed.createComponent(CreditLimitBar);
    fixture.componentRef.setInput('creditLimit', '1000.00');
    fixture.componentRef.setInput('usedLimit', '1350.00');
    fixture.componentRef.setInput('availableLimit', '-350.00');
    fixture.detectChanges();

    const bar = fixture.nativeElement.querySelector('[data-testid="credit-limit-bar"]') as HTMLElement;
    expect(bar.getAttribute('data-status')).toBe('EXCEEDED');
    expect(bar.textContent).toContain('Excedido em');
    expect(bar.textContent).toContain('R$ 350,00');
    expect(bar.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('100');
  });
});
