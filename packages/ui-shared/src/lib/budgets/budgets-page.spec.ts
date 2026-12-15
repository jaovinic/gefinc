import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { BudgetsSummary, Category } from '@gefinc/core-models';
import { currentMonth } from '@gefinc/utils';
import { API_BASE_URL, NoticeService } from '../api';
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

  function render(summary: BudgetsSummary = SUMMARY) {
    const fixture = TestBed.createComponent(BudgetsPage);
    fixture.detectChanges();
    http.expectOne('/api/v1/accounts?includeInactive=true').flush([]);
    http.expectOne('/api/v1/categories').flush(CATEGORIES);
    http.expectOne(`/api/v1/budgets?month=${month}`).flush(summary);
    fixture.detectChanges();
    return {
      fixture,
      el: fixture.nativeElement as HTMLElement,
      page: fixture.componentInstance as unknown as {
        month: { set: (m: string) => void };
        form: { patchValue: (v: Record<string, unknown>) => void; getRawValue: () => { categoryId: number } };
        save: () => void;
        startCreate: () => void;
        startEdit: (item: BudgetsSummary['items'][number]) => void;
      },
    };
  }

  it('ignora a resposta antiga ao trocar de mês depressa', () => {
    const { fixture, el, page } = render();
    page.month.set('2020-01');
    fixture.detectChanges();
    const old = http.expectOne('/api/v1/budgets?month=2020-01');
    page.month.set('2020-02');
    fixture.detectChanges();
    http.expectOne('/api/v1/budgets?month=2020-02').flush({ ...SUMMARY, month: '2020-02', items: [] });
    old.flush(SUMMARY);
    fixture.detectChanges();

    expect(el.querySelector('[data-budget-category="1"]')).toBeNull();
    expect(el.textContent).toContain('Nenhum orçamento definido');
  });

  it('avisa que o ajuste do mês continua valendo ao salvar o padrão', () => {
    const { page } = render();
    page.startCreate();
    page.form.patchValue({ categoryId: 1, limitAmount: '900.00' });
    page.save();
    http.expectOne(`/api/v1/budgets/1?month=${month}`).flush({ ...SUMMARY.items[0], scope: 'MONTHLY' });
    http.expectOne(`/api/v1/budgets?month=${month}`).flush(SUMMARY);

    expect(TestBed.inject(NoticeService).toasts().at(-1)?.message).toContain('ajuste deste mês continua valendo');
  });

  it('com tudo orçado não pré-seleciona categoria e avisa que salvar substitui o limite', () => {
    const items = [1, 2].map((categoryId) => ({ ...SUMMARY.items[0], categoryId }));
    const { fixture, el, page } = render({ ...SUMMARY, items });
    (el.querySelector('[data-testid="new-budget-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(page.form.getRawValue().categoryId).toBe(0);
    expect(el.querySelector('form')?.textContent).toContain('substitui o limite');
  });

  const createButton = (el: HTMLElement) => el.querySelector('[data-testid="new-budget-btn"]') as HTMLButtonElement;
  const warningText = (el: HTMLElement) =>
    el.querySelector('[data-testid="budget-replace-warning"]')?.textContent?.trim() ?? null;

  function chooseScope(fixture: ReturnType<typeof render>['fixture'], el: HTMLElement, value: 'default' | 'monthly') {
    (el.querySelector(`[data-testid="scope-${value}"] input`) as HTMLInputElement).click();
    fixture.detectChanges();
  }

  it('não deixa definir orçamento enquanto o resumo carrega, falha ou troca de mês', () => {
    const fixture = TestBed.createComponent(BudgetsPage);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const page = fixture.componentInstance as unknown as {
      month: { set: (m: string) => void };
      startCreate: () => void;
      load: () => void;
    };
    http.expectOne('/api/v1/accounts?includeInactive=true').flush([]);
    http.expectOne('/api/v1/categories').flush(CATEGORIES);
    fixture.detectChanges();

    const pending = http.expectOne(`/api/v1/budgets?month=${month}`);
    expect(createButton(el).disabled).toBe(true);
    page.startCreate();
    fixture.detectChanges();
    expect(el.querySelector('form')).toBeNull();

    pending.flush({ status: 500 }, { status: 500, statusText: 'Erro' });
    fixture.detectChanges();
    expect(createButton(el).disabled).toBe(true);

    page.load();
    http.expectOne(`/api/v1/budgets?month=${month}`).flush(SUMMARY);
    fixture.detectChanges();
    expect(createButton(el).disabled).toBe(false);

    page.month.set('2020-01');
    fixture.detectChanges();
    expect(createButton(el).disabled).toBe(true);
    http.expectOne('/api/v1/budgets?month=2020-01').flush(SUMMARY);
  });

  it('com a recarga falha depois de salvar, não deixa definir nem editar sobre o resumo antigo', () => {
    const { fixture, el, page } = render();
    page.startCreate();
    page.form.patchValue({ categoryId: 2, limitAmount: '300.00' });
    page.save();
    http.expectOne(`/api/v1/budgets/2?month=${month}`).flush({ ...SUMMARY.items[0], categoryId: 2 });
    http.expectOne(`/api/v1/budgets?month=${month}`).flush({ status: 500 }, { status: 500, statusText: 'Erro' });
    fixture.detectChanges();

    expect(createButton(el).disabled).toBe(true);
    page.startCreate();
    fixture.detectChanges();
    expect(el.querySelector('form')).toBeNull();
    // Linhas (com o menu Editar) e atalhos de categoria sem orçamento saem junto com o resumo.
    expect(el.querySelector('[data-budget-category]')).toBeNull();
    expect(el.querySelector('[data-testid="unbudgeted-categories"]')).toBeNull();
  });

  it('fecha o painel aberto quando o mês muda, para não salvar sem o aviso', () => {
    const { fixture, el, page } = render();
    createButton(el).click();
    fixture.detectChanges();
    expect(el.querySelector('form')).not.toBeNull();

    page.month.set('2020-01');
    fixture.detectChanges();

    expect(el.querySelector('form')).toBeNull();
    http.expectOne('/api/v1/budgets?month=2020-01').flush(SUMMARY);
  });

  it('avisa, na criação, o que cada escopo substitui numa categoria já orçada', () => {
    const { fixture, el, page } = render();
    createButton(el).click();
    fixture.detectChanges();
    page.form.patchValue({ categoryId: 1 });
    chooseScope(fixture, el, 'monthly');
    expect(warningText(el)).toContain('substitui o limite apenas em');

    chooseScope(fixture, el, 'default');
    expect(warningText(el)).toContain('substitui o padrão mensal atual');
    expect(warningText(el)).toContain('1.000,00');
  });

  it('avisa, na edição de um ajuste, que trocar para o padrão substitui o padrão existente', () => {
    const item = { ...SUMMARY.items[0], scope: 'MONTHLY' as const, limitAmount: '1500.00', referenceMonth: month };
    const { fixture, el, page } = render({ ...SUMMARY, items: [item] });
    page.startEdit(item);
    fixture.detectChanges();
    expect(warningText(el)).toBeNull();

    chooseScope(fixture, el, 'default');
    expect(warningText(el)).toContain('substitui o padrão mensal atual');
    expect(warningText(el)).toContain('1.000,00');
    expect(warningText(el)).toContain('continua valendo');
  });

  it('não diz que há substituição quando o ajuste não tem padrão', () => {
    const item = {
      ...SUMMARY.items[0],
      scope: 'MONTHLY' as const,
      hasDefault: false,
      defaultLimitAmount: null,
      referenceMonth: month,
    };
    const { fixture, el, page } = render({ ...SUMMARY, items: [item] });
    page.startEdit(item);
    fixture.detectChanges();
    chooseScope(fixture, el, 'default');

    expect(warningText(el)).toContain('ainda não tem padrão mensal');
    expect(warningText(el)).not.toContain('substitui');
  });

  it('informa o percentual real e a situação na barra de consumo', () => {
    const items = [{ ...SUMMARY.items[0], usagePercent: 150, status: 'EXCEEDED' as const }];
    const { el } = render({ ...SUMMARY, items });
    const bar = el.querySelector('[data-budget-category="1"] [role="progressbar"]');

    expect(bar?.getAttribute('aria-valuetext')).toContain('150,0%');
    expect(bar?.getAttribute('aria-valuetext')).toContain('Estourado');
  });
});
