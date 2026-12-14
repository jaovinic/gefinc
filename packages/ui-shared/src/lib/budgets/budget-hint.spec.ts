import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { BudgetsSummary } from '@gefinc/core-models';
import { API_BASE_URL } from '../api';
import { BudgetHint } from './budget-hint';

const summary: BudgetsSummary = {
  month: '2026-11',
  totalBudgeted: '1500.00',
  totalSpent: '1300.00',
  totalRemaining: '200.00',
  usagePercent: 86.7,
  status: 'WARNING',
  items: [
    {
      categoryId: 1,
      categoryName: 'Alimentação',
      colorHex: '#10B981',
      limitAmount: '1000.00',
      spentAmount: '850.00',
      remainingAmount: '150.00',
      usagePercent: 85,
      status: 'WARNING',
      scope: 'DEFAULT',
      hasDefault: true,
      defaultLimitAmount: '1000.00',
      referenceMonth: null,
    },
    {
      categoryId: 2,
      categoryName: 'Lazer',
      colorHex: '#F59E0B',
      limitAmount: '500.00',
      spentAmount: '550.00',
      remainingAmount: '-50.00',
      usagePercent: 110,
      status: 'EXCEEDED',
      scope: 'MONTHLY',
      hasDefault: false,
      defaultLimitAmount: null,
      referenceMonth: '2026-11',
    },
  ],
};

describe('BudgetHint', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BudgetHint],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api/v1' }],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('exibe aviso WARNING com restante disponível e muda para EXCEEDED conforme o valor digitado', () => {
    const fixture = TestBed.createComponent(BudgetHint);
    fixture.componentRef.setInput('kind', 'EXPENSE');
    fixture.componentRef.setInput('categoryId', 1);
    fixture.componentRef.setInput('month', '2026-11');
    fixture.componentRef.setInput('pendingAmount', '50.00');
    fixture.detectChanges();

    http.expectOne('/api/v1/budgets?month=2026-11').flush(summary);
    fixture.detectChanges();

    const hint = fixture.nativeElement.querySelector('[data-testid="budget-hint"]') as HTMLElement;
    expect(hint).not.toBeNull();
    expect(hint.getAttribute('data-status')).toBe('WARNING');
    expect(hint.textContent).toContain('Restante disponível');

    fixture.componentRef.setInput('pendingAmount', '200.00');
    fixture.detectChanges();
    expect(hint.getAttribute('data-status')).toBe('EXCEEDED');
    expect(hint.textContent).toContain('ultrapassa o orçamento');
  });

  it('não exibe aviso nem consulta API quando a natureza é INCOME', () => {
    const fixture = TestBed.createComponent(BudgetHint);
    fixture.componentRef.setInput('kind', 'INCOME');
    fixture.componentRef.setInput('categoryId', 1);
    fixture.componentRef.setInput('month', '2026-11');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="budget-hint"]')).toBeNull();
  });
});
