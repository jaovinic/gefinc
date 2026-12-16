jest.mock('chart.js', () => {
  class Chart {
    static register = jest.fn();
    destroy = jest.fn();
    update = jest.fn();
    data: unknown;
    options: unknown;
    constructor(_el: unknown, config: { data: unknown; options: unknown }) {
      this.data = config.data;
      this.options = config.options;
    }
  }
  return {
    Chart,
    DoughnutController: {},
    ArcElement: {},
    BarController: {},
    BarElement: {},
    LineController: {},
    LineElement: {},
    PointElement: {},
    CategoryScale: {},
    LinearScale: {},
    Tooltip: {},
    Legend: {},
  };
});

import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { currentMonth } from '@gefinc/utils';
import { API, configureHttpTesting } from '../../testing/testbed';
import { DashboardPage } from './dashboard-page';

const month = currentMonth();

class StubIntersectionObserver {
  observe = jest.fn();
  unobserve = jest.fn();
  disconnect = jest.fn();
}

describe('DashboardPage — comparativo, comprometimento e histórico', () => {
  const realObserver = globalThis.IntersectionObserver;
  beforeAll(() => {
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = StubIntersectionObserver;
  });
  afterAll(() => {
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = realObserver;
  });

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  afterEach(() => {
    const http = TestBed.inject(HttpTestingController);
    http
      .match((r) => r.url === `${API}/budgets`)
      .forEach((r) => r.flush({ month, totalBudgeted: '0.00', totalSpent: '0.00', totalRemaining: '0.00', usagePercent: 0, status: 'OK', items: [] }));
    http.match((r) => r.url === `${API}/goals`).forEach((r) => r.flush({ items: [] }));
    http.verify();
  });

  it('exibe deltas nos KPIs, card de comprometimento de renda e gráfico histórico de 6/12 meses', () => {
    const { http, flushReference } = configureHttpTesting();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();

    flushReference();
    http.expectOne(`${API}/balances`).flush({ asOf: '2026-11-15', total: '3000.00', accounts: [], unlinkedCardPayments: '0.00' });
    http
      .expectOne((r) => r.url === `${API}/dashboard`)
      .flush({
        month,
        totalMonth: '2500.00',
        totalToDue: '500.00',
        totalPaid: '2000.00',
        overdueTotal: '0.00',
        totalIncome: '5000.00',
        totalReceived: '5000.00',
        byCategory: [],
        byCard: [],
        comparison: {
          previousMonthIncome: '4000.00',
          previousMonthExpense: '2000.00',
          incomeDeltaPercent: 25.0,
          expenseDeltaPercent: 25.0,
          threeMonthAvgIncome: '4500.00',
          threeMonthAvgExpense: '2200.00',
        },
        incomeCommitment: {
          fixedAmount: '1500.00',
          installmentAmount: '500.00',
          variableAmount: '500.00',
          committedAmount: '2000.00',
          freeMargin: '3000.00',
          commitmentRatio: 40.0,
          savingsRate: 50.0,
        },
      });
    http
      .expectOne((r) => r.url === `${API}/dashboard/history` && r.params.get('months') === '6')
      .flush([
        { month: '2026-10', income: '4000.00', expense: '2000.00', net: '2000.00', savingsRate: 50.0 },
        { month: '2026-11', income: '5000.00', expense: '2500.00', net: '2500.00', savingsRate: 50.0 },
      ]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="income-delta"]')?.textContent).toContain('+25,0%');
    expect(el.querySelector('[data-testid="expense-delta"]')?.textContent).toContain('+25,0%');

    const commitment = el.querySelector('[data-testid="income-commitment"]');
    expect(commitment).not.toBeNull();
    expect(commitment?.textContent).toContain('40,0%');
    expect(commitment?.textContent).toContain('Saudável');
    expect(commitment?.textContent).toContain('R$ 1.500,00');
    expect(commitment?.textContent).toContain('R$ 500,00');
    expect(commitment?.textContent).toContain('R$ 3.000,00');
    expect(commitment?.textContent).toContain('50,0%');

    const historyCard = el.querySelector('[data-testid="dashboard-history"]');
    expect(historyCard).not.toBeNull();

    // Alterna de 6 para 12 meses.
    const btn12 = el.querySelector<HTMLButtonElement>('[data-history-months="12"]');
    btn12?.click();
    fixture.detectChanges();
    http
      .expectOne((r) => r.url === `${API}/dashboard/history` && r.params.get('months') === '12')
      .flush([{ month: '2026-11', income: '5000.00', expense: '2500.00', net: '2500.00', savingsRate: 50.0 }]);
    fixture.detectChanges();
    expect(btn12?.getAttribute('aria-checked')).toBe('true');
  });

  it('omite badges de variação quando não há histórico no mês anterior', () => {
    const { http, flushReference } = configureHttpTesting();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();

    flushReference();
    http.expectOne(`${API}/balances`).flush({ asOf: '2026-11-15', total: '0.00', accounts: [], unlinkedCardPayments: '0.00' });
    http
      .expectOne((r) => r.url === `${API}/dashboard`)
      .flush({
        month,
        totalMonth: '300.00',
        totalToDue: '300.00',
        totalPaid: '0.00',
        overdueTotal: '0.00',
        totalIncome: '0.00',
        totalReceived: '0.00',
        byCategory: [],
        byCard: [],
        comparison: {
          previousMonthIncome: '0.00',
          previousMonthExpense: '0.00',
          threeMonthAvgIncome: '0.00',
          threeMonthAvgExpense: '0.00',
        },
        incomeCommitment: {
          fixedAmount: '0.00',
          installmentAmount: '0.00',
          variableAmount: '300.00',
          committedAmount: '0.00',
          freeMargin: '0.00',
        },
      });
    http.expectOne((r) => r.url === `${API}/dashboard/history`).flush([]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="income-delta"]')).toBeNull();
    expect(el.querySelector('[data-testid="expense-delta"]')).toBeNull();
    expect(el.querySelector('[data-testid="dashboard-history"]')).toBeNull();
  });
});
