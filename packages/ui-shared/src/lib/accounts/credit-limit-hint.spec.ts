import { TestBed } from '@angular/core/testing';
import type { Account } from '@gefinc/core-models';
import { CreditLimitHint } from './credit-limit-hint';

const card = (overrides: Partial<Account> = {}): Account =>
  ({
    id: 2,
    name: 'Nubank',
    type: 'CREDIT_CARD',
    closingDay: 10,
    dueDay: 17,
    openingBalance: '0.00',
    includeInBalance: true,
    active: true,
    version: 0,
    creditLimit: '1000.00',
    usedLimit: '700.00',
    availableLimit: '300.00',
    ...overrides,
  }) as Account;

describe('CreditLimitHint', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [CreditLimitHint] });
  });

  it('exibe WARNING a partir de 80% e muda para EXCEEDED quando ultrapassa o limite', () => {
    const fixture = TestBed.createComponent(CreditLimitHint);
    fixture.componentRef.setInput('kind', 'EXPENSE');
    fixture.componentRef.setInput('account', card());
    fixture.componentRef.setInput('purchaseTotal', '150.00');
    fixture.detectChanges();

    const hint = fixture.nativeElement.querySelector('[data-testid="credit-limit-hint"]') as HTMLElement;
    expect(hint).not.toBeNull();
    expect(hint.getAttribute('data-status')).toBe('WARNING');
    expect(hint.textContent).toContain('Restante disponível');

    fixture.componentRef.setInput('purchaseTotal', '400.00');
    fixture.detectChanges();
    expect(hint.getAttribute('data-status')).toBe('EXCEEDED');
    expect(hint.textContent).toContain('ultrapassa o limite do cartão');
  });

  it('não exibe aviso quando a natureza é INCOME ou o cartão não tem limite', () => {
    const fixture = TestBed.createComponent(CreditLimitHint);
    fixture.componentRef.setInput('kind', 'INCOME');
    fixture.componentRef.setInput('account', card());
    fixture.componentRef.setInput('purchaseTotal', '500.00');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="credit-limit-hint"]')).toBeNull();

    fixture.componentRef.setInput('kind', 'EXPENSE');
    fixture.componentRef.setInput('account', card({ creditLimit: undefined, availableLimit: undefined }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="credit-limit-hint"]')).toBeNull();
  });
});
