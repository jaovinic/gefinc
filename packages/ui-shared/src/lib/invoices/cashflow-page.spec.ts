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
    LineController: {},
    LineElement: {},
    PointElement: {},
    CategoryScale: {},
    LinearScale: {},
    Filler: {},
    Tooltip: {},
  };
});

import { HttpTestingController } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API, configureHttpTesting } from '../../testing/testbed';
import { Viewport } from '../viewport/viewport';
import { CashflowPage } from './cashflow-page';

const SAMPLE_MONTHS = [
  {
    month: '2026-11',
    expectedIncome: '5000.00',
    expectedExpense: '1200.00',
    residual: '3800.00',
    openingBalance: '1000.00',
    projectedEndBalance: '4800.00',
  },
  {
    month: '2026-12',
    expectedIncome: '0.00',
    expectedExpense: '9000.00',
    residual: '-9000.00',
    openingBalance: '4800.00',
    projectedEndBalance: '-4200.00',
  },
];

const SAMPLE_DAILY = {
  month: '2026-11',
  openingBalance: '1000.00',
  lowestBalance: '-200.00',
  lowestBalanceDate: '2026-11-12',
  days: [
    { date: '2026-11-10', income: '0.00', expense: '0.00', projectedBalance: '1000.00' },
    { date: '2026-11-12', income: '0.00', expense: '1200.00', projectedBalance: '-200.00' },
    { date: '2026-11-15', income: '5000.00', expense: '0.00', projectedBalance: '4800.00' },
  ],
};

/** Fundo de perigo translúcido; o token "-soft" é cor de texto e apagaria o conteúdo. */
function expectDangerTint(element: Element | null) {
  expect(element?.classList).toContain('bg-gefinc-danger/10');
  expect(element?.className).not.toContain('-soft');
}

describe('CashflowPage', () => {
  // Fixa o "mês atual" (só o relógio: os temporizadores seguem reais).
  beforeEach(() =>
    jest.useFakeTimers({
      now: new Date('2026-11-10T12:00:00'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask', 'setImmediate'],
    }),
  );
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('mostra saldo inicial, projetado acumulado, menor saldo e curva diária, destacando negativos', async () => {
    const { http } = configureHttpTesting();
    const fixture = TestBed.createComponent(CashflowPage);
    fixture.detectChanges();

    const monthlyReq = http.expectOne((r) => r.url === `${API}/cashflow`);
    expect(monthlyReq.request.params.get('months')).toBe('12');
    monthlyReq.flush(SAMPLE_MONTHS);

    const dailyReq = http.expectOne((r) => r.url === `${API}/cashflow/daily`);
    dailyReq.flush(SAMPLE_DAILY);

    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-testid="cashflow-opening"]')?.textContent).toContain('R$ 1.000,00');
    expect(el.querySelector('[data-testid="cashflow-lowest-monthly"]')?.textContent).toContain('-R$ 4.200,00');
    expect(el.querySelector('[data-testid="cashflow-lowest-daily"]')?.textContent).toContain('-R$ 200,00');
    expect(el.querySelector('[data-testid="cashflow-lowest-daily"]')?.textContent).toContain('12/11');
    expect(el.querySelector('[data-testid="cashflow-monthly-chart"] canvas')).not.toBeNull();
    expect(el.querySelector('[data-testid="cashflow-daily-section"] canvas')).not.toBeNull();

    // Dias com movimentação/negativos aparecem na lista diária (12/11 e 15/11).
    const dayRows = el.querySelectorAll('[data-testid="cashflow-day-row"]');
    expect(dayRows).toHaveLength(2);
    expect(dayRows[0].textContent).toContain('12/11');
    expect(dayRows[0].textContent).toContain('-R$ 200,00');

    // Tabela mensal exibe saldo inicial, receitas, despesas, residual e saldo projetado.
    expect(el.textContent).toContain('R$ 3.800,00');
    expect(el.textContent).toContain('R$ 4.800,00');
    expect(el.textContent).toContain('-R$ 4.200,00');
    const tableNegatives = el.querySelectorAll('table [data-negative="true"]');
    expect(tableNegatives).toHaveLength(1);
    expect(tableNegatives[0].className).toContain('text-gefinc-danger');

    expectDangerTint(el.querySelector('[data-testid="cashflow-lowest-monthly"]'));
    expectDangerTint(el.querySelector('[data-testid="cashflow-lowest-daily"]'));
    expectDangerTint(el.querySelector('[data-testid="cashflow-monthly-chart"] [role="status"]'));
    expectDangerTint(el.querySelector('[data-testid="cashflow-daily-section"] [role="status"]'));
    expectDangerTint(dayRows[0]);
    expectDangerTint(tableNegatives[0].closest('tr'));
  });

  it('sem saldo negativo os cartões ficam na superfície padrão e não há selo', async () => {
    const { http } = configureHttpTesting();
    const fixture = TestBed.createComponent(CashflowPage);
    fixture.detectChanges();
    http.expectOne((r) => r.url === `${API}/cashflow`).flush([SAMPLE_MONTHS[0]]);
    http
      .expectOne((r) => r.url === `${API}/cashflow/daily`)
      .flush({ ...SAMPLE_DAILY, lowestBalance: '1000.00', days: [SAMPLE_DAILY.days[2]] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    for (const id of ['cashflow-lowest-monthly', 'cashflow-lowest-daily']) {
      const card = el.querySelector(`[data-testid="${id}"]`);
      expect(card).not.toBeNull();
      expect(card?.className).not.toContain('gefinc-danger');
    }
    expect(el.querySelector('[role="status"]')).toBeNull();
  });

  it('erro ao carregar mostra nova tentativa', async () => {
    const { http } = configureHttpTesting();
    const fixture = TestBed.createComponent(CashflowPage);
    fixture.detectChanges();
    http.expectOne((r) => r.url === `${API}/cashflow`).flush({}, { status: 500, statusText: 'Server Error' });
    http.expectOne((r) => r.url === `${API}/cashflow/daily`).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('erro inesperado');
  });

  it('no celular mostra um cartão por mês, sem tabela, com saldo inicial e projetado destacando negativo', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: Viewport, useValue: { compact: signal(true) } }] });
    const { http } = configureHttpTesting();
    const fixture = TestBed.createComponent(CashflowPage);
    fixture.detectChanges();
    http.expectOne((r) => r.url === `${API}/cashflow`).flush(SAMPLE_MONTHS);
    http.expectOne((r) => r.url === `${API}/cashflow/daily`).flush(SAMPLE_DAILY);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('table')).toBeNull();
    const cards = el.querySelectorAll('[data-testid="cashflow-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('nov/2026');
    expect(cards[0].textContent).not.toContain('2026-11');
    expect(cards[0].textContent).toContain('Saldo inicial');
    expect(cards[0].textContent).toContain('R$ 1.000,00');
    expect(cards[0].textContent).toContain('Receitas previstas');
    expect(cards[0].textContent).toContain('R$ 5.000,00');
    expect(cards[0].textContent).toContain('Saldo projetado');
    expect(cards[0].textContent).toContain('R$ 4.800,00');

    const cardNegatives = el.querySelectorAll('[data-testid="cashflow-card"] [data-negative="true"]');
    expect(cardNegatives).toHaveLength(1);
    expect(cardNegatives[0].className).toContain('text-gefinc-danger');
    expect(cardNegatives[0].textContent).toContain('-R$ 4.200,00');
    expectDangerTint(cards[1].querySelector('span.rounded-full'));
  });

  describe('meses passados', () => {
    const past = { ...SAMPLE_MONTHS[1], month: '2026-10', openingBalance: '100.00', projectedEndBalance: '-9900.00' };

    function open(compact: boolean, months: unknown[], daily: unknown) {
      TestBed.configureTestingModule({ providers: [{ provide: Viewport, useValue: { compact: signal(compact) } }] });
      const { http } = configureHttpTesting();
      const fixture = TestBed.createComponent(CashflowPage);
      fixture.detectChanges();
      http.expectOne((r) => r.url === `${API}/cashflow`).flush(months);
      http.expectOne((r) => r.url === `${API}/cashflow/daily`).flush(daily);
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it.each([
      ['tabela', false, 'tbody tr'],
      ['cartões', true, '[data-testid="cashflow-card"]'],
    ])('em %s são marcados como realizados e não contam como projeção', (_, compact, rows) => {
      const el = open(compact, [past, ...SAMPLE_MONTHS], SAMPLE_DAILY);

      const marked = Array.from(el.querySelectorAll(rows)).map((row) => row.querySelector('[data-testid="cashflow-realized"]') !== null);
      expect(marked).toEqual([true, false, false]);
      // O pior saldo (out, realizado) fica de fora: o menor projetado é o de dez.
      expect(el.querySelector('[data-testid="cashflow-lowest-monthly"]')?.textContent).toContain('-R$ 4.200,00');
      expect(el.querySelector('[data-testid="cashflow-monthly-chart"] [role="status"]')?.textContent).toContain('1 mês negativo');
      expect(el.querySelector('[data-testid="cashflow-daily-section"] h2')?.textContent).not.toContain('saldo realizado');
    });

    it('a curva de mês passado avisa que é o saldo realizado e só com passado não há projeção', () => {
      const el = open(false, [past], { ...SAMPLE_DAILY, month: '2026-10' });

      expect(el.querySelector('[data-testid="cashflow-daily-section"] h2')?.textContent).toContain('saldo realizado');
      expect(el.querySelector('[data-testid="cashflow-lowest-monthly"]')).toBeNull();
      expect(el.querySelector('[data-testid="cashflow-monthly-chart"] [role="status"]')).toBeNull();
    });
  });
});
