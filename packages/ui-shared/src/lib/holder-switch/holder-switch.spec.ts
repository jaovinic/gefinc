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
    Filler: {},
    Tooltip: {},
    Legend: {},
  };
});

import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Account } from '@gefinc/core-models';
import { API, configureHttpTesting } from '../../testing/testbed';
import { HolderViewService } from '../api/holder-view.service';
import { ReferenceData } from '../api/reference-data';
import { DashboardPage } from '../dashboard/dashboard-page';
import { CashflowPage } from '../invoices/cashflow-page';
import { HolderSwitch } from './holder-switch';

const PF_ACCOUNT: Account = {
  id: 1,
  name: 'Itaú PF',
  type: 'CHECKING',
  holderType: 'PF',
  icon: 'bank',
  openingBalance: '1000.00',
  includeInBalance: true,
  active: true,
  version: 0,
};

const PJ_ACCOUNT: Account = {
  id: 2,
  name: 'Cora PJ',
  type: 'CHECKING',
  holderType: 'PJ',
  icon: 'building',
  openingBalance: '5000.00',
  includeInBalance: true,
  active: true,
  version: 0,
};

describe('HolderSwitch & visão PF/PJ', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('fica oculto quando o usuário só possui contas de um titular', () => {
    configureHttpTesting();
    const ref = TestBed.inject(ReferenceData);
    ref.accounts.set([PF_ACCOUNT]);

    const fixture = TestBed.createComponent(HolderSwitch);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="holder-switch"]')).toBeNull();
    expect(TestBed.inject(HolderViewService).effective()).toBeNull();
  });

  it('aparece com contas PF e PJ, alterna o titular e persiste em localStorage', () => {
    configureHttpTesting();
    const ref = TestBed.inject(ReferenceData);
    ref.accounts.set([PF_ACCOUNT, PJ_ACCOUNT]);

    const fixture = TestBed.createComponent(HolderSwitch);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const sw = el.querySelector('[data-testid="holder-switch"]');
    expect(sw).not.toBeNull();

    const pjBtn = el.querySelector<HTMLButtonElement>('[data-holder-option="PJ"]');
    expect(pjBtn).not.toBeNull();
    pjBtn?.click();
    fixture.detectChanges();

    const service = TestBed.inject(HolderViewService);
    expect(service.selected()).toBe('PJ');
    expect(service.effective()).toBe('PJ');
    expect(localStorage.getItem('gefinc.holderView')).toBe('PJ');
    expect(pjBtn?.getAttribute('aria-checked')).toBe('true');

    const allBtn = el.querySelector<HTMLButtonElement>('[data-holder-option="ALL"]');
    allBtn?.click();
    fixture.detectChanges();
    expect(service.selected()).toBeNull();
    expect(localStorage.getItem('gefinc.holderView')).toBeNull();
  });

  it('DashboardPage envia holderType=PJ e exibe o resumo de transferências inter-titular', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const { http } = configureHttpTesting();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();

    http.expectOne(`${API}/accounts?includeInactive=true`).flush([PF_ACCOUNT, PJ_ACCOUNT]);
    http.expectOne(`${API}/categories`).flush([]);
    http.expectOne(`${API}/balances`).flush({ asOf: '2026-11-10', total: '6000.00', accounts: [], unlinkedCardPayments: '0.00' });
    http.match((r) => r.url === `${API}/dashboard/history`).forEach((r) => r.flush([]));
    http.expectOne(`${API}/goals?status=ACTIVE`).flush({ items: [] });
    http
      .expectOne((r) => r.url === `${API}/dashboard` && !r.params.has('holderType'))
      .flush({
        month: '2026-11',
        totalMonth: '100.00',
        totalToDue: '100.00',
        totalPaid: '0.00',
        overdueTotal: '0.00',
        totalIncome: '0.00',
        totalReceived: '0.00',
        byCategory: [],
        byCard: [],
      });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const pjBtn = el.querySelector<HTMLButtonElement>('[data-holder-option="PJ"]');
    expect(pjBtn).not.toBeNull();
    pjBtn?.click();
    fixture.detectChanges();

    http
      .expectOne((r) => r.url === `${API}/balances` && r.params.get('holderType') === 'PJ')
      .flush({ asOf: '2026-11-10', total: '3000.00', accounts: [], unlinkedCardPayments: '0.00' });
    http
      .expectOne((r) => r.url === `${API}/dashboard/history` && r.params.get('holderType') === 'PJ')
      .flush([]);
    http
      .expectOne((r) => r.url === `${API}/dashboard` && r.params.get('holderType') === 'PJ')
      .flush({
        month: '2026-11',
        totalMonth: '500.00',
        totalToDue: '500.00',
        totalPaid: '0.00',
        overdueTotal: '0.00',
        totalIncome: '8000.00',
        totalReceived: '8000.00',
        byCategory: [],
        byCard: [],
        interHolderTransfers: { inflow: '500.00', outflow: '2500.00', net: '-2000.00' },
      });
    fixture.detectChanges();

    const card = el.querySelector('[data-testid="inter-holder-transfers"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('Aportes da PF');
    expect(card?.textContent).toContain('R$ 500,00');
    expect(card?.textContent).toContain('Retiradas para PF (pró-labore)');
    expect(card?.textContent).toContain('R$ 2.500,00');
    expect(card?.textContent).toContain('-R$ 2.000,00');

    http
      .match((r) => r.url === `${API}/budgets`)
      .forEach((r) => r.flush({ month: '2026-11', totalBudgeted: '0.00', totalSpent: '0.00', totalRemaining: '0.00', usagePercent: 0, status: 'OK', items: [] }));
    TestBed.inject(HttpTestingController).verify();
  });

  it('CashflowPage envia holderType=PF em /cashflow e /cashflow/daily', () => {
    const { http } = configureHttpTesting();
    const ref = TestBed.inject(ReferenceData);
    ref.accounts.set([PF_ACCOUNT, PJ_ACCOUNT]);
    TestBed.inject(HolderViewService).set('PF');

    const fixture = TestBed.createComponent(CashflowPage);
    fixture.detectChanges();

    const monthly = http.expectOne((r) => r.url === `${API}/cashflow` && r.params.get('holderType') === 'PF');
    monthly.flush([
      {
        month: '2026-11',
        expectedIncome: '2000.00',
        expectedExpense: '300.00',
        residual: '1700.00',
        openingBalance: '3000.00',
        projectedEndBalance: '4700.00',
      },
    ]);
    const daily = http.expectOne((r) => r.url === `${API}/cashflow/daily` && r.params.get('holderType') === 'PF');
    daily.flush({
      month: '2026-11',
      openingBalance: '3000.00',
      lowestBalance: '3000.00',
      lowestBalanceDate: '2026-11-10',
      days: [{ date: '2026-11-10', income: '0.00', expense: '0.00', projectedBalance: '3000.00' }],
    });
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('R$ 4.700,00');
    http
      .match((r) => r.url === `${API}/budgets`)
      .forEach((r) => r.flush({ month: '2026-11', totalBudgeted: '0.00', totalSpent: '0.00', totalRemaining: '0.00', usagePercent: 0, status: 'OK', items: [] }));
    TestBed.inject(HttpTestingController).verify();
  });
});
