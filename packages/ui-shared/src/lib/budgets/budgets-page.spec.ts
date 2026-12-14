import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { BudgetsSummary, Category } from '@gefinc/core-models';
import { currentMonth } from '@gefinc/utils';
import { API_BASE_URL } from '../api';
import { BudgetsPage } from './budgets-page';

const CATEGORIES: Category[] = [
  { id: 1, name: 'Alimentação', type: 'EXPENSE', colorHex: '#10B981' },
  { id: 2, name: 'Lazer', type: 'EXPENSE', colorHex: '#F59E0B' },
  { id: 3, name: 'Salário', type: 'INCOME', colorHex: '#00E599' },
];

const SUMMARY: BudgetsSummary = {
  month: currentMonth(),
  totalBudgeted: '1000.00',
  totalSpent: '850.00',
  totalRemaining: '150.00',
  usagePercent: 85,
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
  ],
};

describe('BudgetsPage', () => {
  let http: HttpTestingController;
  const month = currentMonth();

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BudgetsPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api/v1' }],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('exibe resumo, progresso por categoria e categorias sem orçamento', () => {
    const fixture = TestBed.createComponent(BudgetsPage);
    fixture.detectChanges();

    http.expectOne('/api/v1/accounts?includeInactive=true').flush([]);
    http.expectOne('/api/v1/categories').flush(CATEGORIES);
    http.expectOne(`/api/v1/budgets?month=${month}`).flush(SUMMARY);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="budgets-summary-card"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="summary-status-badge"]')?.textContent).toContain('Atenção');
    expect(el.querySelector('[data-budget-category="1"]')?.textContent).toContain('Alimentação');
    // Lazer aparece como categoria de despesa sem orçamento; Salário (receita) não aparece.
    const unbudgeted = el.querySelector('[data-testid="unbudgeted-categories"]')?.textContent ?? '';
    expect(unbudgeted).toContain('Lazer');
    expect(unbudgeted).not.toContain('Salário');
  });

  it('permite salvar orçamento com override pontual para o mês selecionado', () => {
    const fixture = TestBed.createComponent(BudgetsPage);
    fixture.detectChanges();

    http.expectOne('/api/v1/accounts?includeInactive=true').flush([]);
    http.expectOne('/api/v1/categories').flush(CATEGORIES);
    http.expectOne(`/api/v1/budgets?month=${month}`).flush({
      month,
      totalBudgeted: '0.00',
      totalSpent: '0.00',
      totalRemaining: '0.00',
      usagePercent: 0,
      status: 'OK',
      items: [],
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[data-testid="new-budget-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Seleciona escopo mensal (override).
    (el.querySelector('[data-testid="scope-monthly"]') as HTMLButtonElement).click();
    const page = fixture.componentInstance as unknown as {
      form: { patchValue: (v: Record<string, unknown>) => void };
      save: () => void;
    };
    page.form.patchValue({ categoryId: 1, limitAmount: '1200.00' });
    page.save();

    const put = http.expectOne(`/api/v1/budgets/1?month=${month}`);
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({ limitAmount: '1200.00', referenceMonth: month });
    put.flush(SUMMARY.items[0]);

    http.expectOne(`/api/v1/budgets?month=${month}`).flush(SUMMARY);
    fixture.detectChanges();

    expect(el.querySelector('[data-budget-category="1"]')).not.toBeNull();
  });
});
