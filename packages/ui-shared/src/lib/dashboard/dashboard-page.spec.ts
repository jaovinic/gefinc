jest.mock('chart.js', () => {
  class Chart {
    static register = jest.fn();
    data: unknown;
    constructor(_canvas: unknown, config: { data: unknown }) {
      this.data = config.data;
    }
    update = jest.fn();
    destroy = jest.fn();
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
import { type ComponentFixture, DeferBlockState, TestBed } from '@angular/core/testing';
import { NoticeService } from '../api';
import { APP_PATHS } from '../layout/app-paths';
import { provideRouter } from '@angular/router';
import { currentMonth } from '@gefinc/utils';
import { API, configureHttpTesting } from '../../testing/testbed';
import { DashboardPage } from './dashboard-page';

const month = currentMonth();
const full = {
  month, totalMonth: '380.50', totalToDue: '250.00', totalPaid: '40.00', overdueTotal: '90.50',
  totalIncome: '5000.00', totalReceived: '3000.00',
  byCategory: [
    { categoryId: 10, name: 'Alimentação', colorHex: '#F97316', amount: '240.50' },
    { categoryId: 11, name: 'Lazer', colorHex: '#EC4899', amount: '40.00' },
  ],
  byCard: [{ accountId: 2, name: 'Nubank', amount: '100.00' }],
};

const balances = {
  asOf: '2026-11-10',
  total: '1300.00',
  accounts: [
    { accountId: 1, name: 'Itaú', type: 'CHECKING', active: true, includeInBalance: true, balance: '1500.00', openingBalance: '0.00' },
    { accountId: 3, name: 'Carteira', type: 'CASH', active: true, includeInBalance: true, balance: '-200.00', openingBalance: '0.00' },
  ],
  unlinkedCardPayments: '0.00',
};
const emptyMonth = {
  ...full, totalMonth: '0.00', totalPaid: '0.00', totalToDue: '0.00', overdueTotal: '0.00', totalIncome: '0.00', totalReceived: '0.00', byCategory: [], byCard: [],
};

/** O jsdom não tem IntersectionObserver: este duplo deixa o teste decidir quando os gráficos entram na tela. */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  static visible = true;
  private readonly targets = new Set<Element>();
  constructor(private readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.instances.push(this);
  }
  observe(target: Element): void {
    this.targets.add(target);
    if (FakeIntersectionObserver.visible) Promise.resolve().then(() => this.show());
  }
  show(): void {
    const entries = [...this.targets].map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry);
    this.targets.clear();
    if (entries.length) this.callback(entries, this as unknown as IntersectionObserver);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
  }
  disconnect(): void {
    this.targets.clear();
  }
}

describe('DashboardPage', () => {
  const realObserver = globalThis.IntersectionObserver;
  beforeAll(() => {
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeIntersectionObserver;
  });
  afterAll(() => {
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = realObserver;
  });
  beforeEach(() => {
    FakeIntersectionObserver.instances = [];
    FakeIntersectionObserver.visible = true;
  });

  async function setup(body: object, balancesBody: object = balances) {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    ctx.flushReference();
    const request = ctx.http.expectOne((r) => r.url === `${API}/dashboard`);
    expect(request.request.params.get('month')).toBe(month);
    request.flush(body);
    ctx.http.expectOne((r) => r.method === 'GET' && r.url === `${API}/balances`).flush(balancesBody);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { ...ctx, fixture, el: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));
  afterEach(() => {
    const http = TestBed.inject(HttpTestingController);
    http.match((r) => r.url === `${API}/dashboard/history`).forEach((r) => r.flush([]));
    http
      .match((r) => r.url === `${API}/budgets`)
      .forEach((r) => r.flush({ month, totalBudgeted: '0.00', totalSpent: '0.00', totalRemaining: '0.00', usagePercent: 0, status: 'OK', items: [] }));
    http.match((r) => r.url === `${API}/goals`).forEach((r) => r.flush({ items: [] }));
    http.verify();
  });

  it('mostra os quatro indicadores em reais', async () => {
    const { el } = await setup(full);
    const text = (id: string) => el.querySelector(`[data-indicator="${id}"]`)?.textContent ?? '';
    expect(text('total-month')).toContain('R$ 380,50');
    expect(text('to-due')).toContain('R$ 250,00');
    expect(text('paid')).toContain('R$ 40,00');
    expect(text('overdue')).toContain('R$ 90,50');
  });

  it('a legenda por cartão mostra o ícone do cartão', async () => {
    const { el } = await setup(full);
    const legend = el.querySelector('ul[aria-label="Legenda do gráfico por cartão"]') as HTMLElement;
    expect(legend.textContent).toContain('Nubank');
    expect(legend.querySelector('svg')).not.toBeNull();
  });

  it('mostra o gráfico de receitas por categoria ao lado do de gastos', async () => {
    const { el, fixture } = await setup({ ...full, byIncomeCategory: [{ categoryId: 90, name: 'Salário', colorHex: '#10B981', amount: '5000.00' }] });

    // Os dois gráficos de rosca carregam o mesmo trecho adiado: o segundo precisa de mais uma volta.
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el.textContent).toContain('Receitas por categoria');
    expect(el.querySelector('[aria-label="Legenda do gráfico de receitas por categoria"]')?.textContent).toContain('Salário');
  });

  /** O card (bloco `.gef-card`) que tem o título dado, ou `undefined` se ele não foi desenhado. */
  const card = (el: HTMLElement, title: string) =>
    [...el.querySelectorAll('h2')].find((h) => h.textContent?.trim() === title)?.parentElement;

  it('sem receita no mês (ou cópia offline antiga, sem o campo) oculta o card e os gastos ocupam a linha', async () => {
    const { el } = await setup(full);

    expect(card(el, 'Receitas por categoria')).toBeUndefined();
    expect(card(el, 'Gastos por categoria')?.classList.contains('lg:col-span-2')).toBe(true);
  });

  it('com gastos e receitas os dois cards dividem a linha', async () => {
    const { el } = await setup({ ...full, byIncomeCategory: [{ categoryId: 90, name: 'Salário', colorHex: '#10B981', amount: '5000.00' }] });

    expect(card(el, 'Receitas por categoria')?.classList.contains('lg:col-span-2')).toBe(false);
    expect(card(el, 'Gastos por categoria')?.classList.contains('lg:col-span-2')).toBe(false);
  });

  it('mostra os gráficos por categoria e por cartão com a legenda', async () => {
    const { el } = await setup(full);
    expect(el.textContent).toContain('Gastos por categoria');
    expect(el.querySelector('[aria-label="Legenda do gráfico por categoria"]')?.textContent).toContain('Alimentação');
    expect(el.querySelector('[aria-label="Legenda do gráfico por cartão"]')?.textContent).toContain('Nubank');
  });

  it('os gráficos só carregam quando chegam à tela: antes mostram um esqueleto', async () => {
    FakeIntersectionObserver.visible = false;
    const { el, fixture } = await setup(full);
    expect(el.querySelector('gef-category-donut')).toBeNull();
    expect(el.querySelector('gef-card-bars')).toBeNull();
    // sem animação infinita: o espaço reservado fica parado até o gráfico entrar na tela
    expect(el.querySelectorAll('[data-testid="chart-placeholder"][aria-hidden="true"]')).toHaveLength(2);
    expect(el.querySelector('[data-testid="chart-placeholder"].animate-pulse, .gef-skeleton[data-testid="chart-placeholder"]')).toBeNull();
    expect(el.querySelector('[data-indicator="paid"]')?.textContent).toContain('R$ 40,00');

    FakeIntersectionObserver.instances.forEach((o) => o.show());
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('gef-category-donut')).not.toBeNull();
    expect(el.querySelector('gef-card-bars')).not.toBeNull();
    expect(el.querySelector('[data-testid="chart-placeholder"]')).toBeNull();
  });

  it('se o trecho de código de um gráfico não carregar, mostra o erro com "Tentar novamente" que recarrega a tela', async () => {
    // O jsdom não consegue falhar um import() real do @defer: renderiza-se o estado @error pela API de testes do Angular.
    FakeIntersectionObserver.visible = false;
    const reload = jest.spyOn(DashboardPage.prototype as unknown as { reloadPage(): void }, 'reloadPage').mockImplementation(() => undefined);
    const { el, fixture } = await setup(full);
    // O primeiro bloco da tela é o do botão Exportar; os outros dois são os gráficos.
    const [, ...blocks] = await fixture.getDeferBlocks();
    expect(blocks).toHaveLength(2);
    for (const block of blocks) await block.render(DeferBlockState.Error);
    fixture.detectChanges();

    const alerts = el.querySelectorAll('gef-error [role="alert"]');
    expect(alerts).toHaveLength(2);
    alerts.forEach((a) => expect(a.textContent).toContain('Não foi possível carregar o gráfico.'));
    expect(el.querySelector('[data-testid="chart-placeholder"]')).toBeNull();
    // sem animação infinita: o erro é estático (sem spinner nem esqueleto pulsando)
    expect(el.querySelector('gef-error .animate-spin, gef-error .animate-pulse, gef-error .gef-skeleton')).toBeNull();

    const retry = alerts[0].querySelector('button') as HTMLButtonElement;
    expect(retry.textContent).toContain('Tentar novamente');
    retry.click();
    expect(reload).toHaveBeenCalledTimes(1);
    reload.mockRestore();
  });

  it('oferece a exportação carregada sob demanda, já em PDF, com o mês e o titular do painel', async () => {
    const { el, fixture, http } = await setup(full);
    const [exportBlock] = await fixture.getDeferBlocks();
    await exportBlock.render(DeferBlockState.Complete);
    fixture.detectChanges();

    (el.querySelector('[data-testid="open-export-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect((el.querySelector('[data-testid="export-format-pdf"]') as HTMLInputElement).checked).toBe(true);
    (el.querySelector('[data-testid="export-submit"]') as HTMLButtonElement).click();

    const req = http.expectOne((r) => r.url === `${API}/reports/summary.pdf`);
    expect(req.request.params.get('month')).toBe(month);
    expect(req.request.params.has('holderType')).toBe(false);
  });

  it('se o trecho do Exportar não carregar, o botão vira "tentar de novo" e recarrega a tela', async () => {
    const reload = jest.spyOn(DashboardPage.prototype as unknown as { reloadPage(): void }, 'reloadPage').mockImplementation(() => undefined);
    const { el, fixture } = await setup(full);
    const [exportBlock] = await fixture.getDeferBlocks();
    await exportBlock.render(DeferBlockState.Error);
    fixture.detectChanges();

    const retry = el.querySelector('[data-testid="export-load-error"]') as HTMLButtonElement;
    expect(retry.textContent).toContain('Exportar');
    retry.click();
    expect(reload).toHaveBeenCalledTimes(1);
    reload.mockRestore();
  });

  it('não mostra mais o card "Saldo do mês" (o saldo vem das contas)', async () => {
    const { el } = await setup(full);
    expect(el.querySelector('[data-indicator="balance"]')).toBeNull();
    expect(el.textContent).not.toContain('Saldo do mês');
  });

  it('mostra o painel de saldo com o saldo geral e uma linha por conta', async () => {
    const { el } = await setup(full);
    const panel = el.querySelector('gef-balance-panel') as HTMLElement;
    expect(panel.className).toContain('block');
    expect(panel.querySelector('[data-indicator="balance-total"] .financial-value')?.textContent).toContain('R$ 1.300,00');
    expect(panel.querySelectorAll('[data-testid="account-balance"]')).toHaveLength(2);
    expect(panel.textContent).toContain('-R$ 200,00');
  });

  it('não mostra conta inativa no painel, mesmo com saldo, e o saldo geral é o total do servidor', async () => {
    const withInactive = {
      ...balances,
      accounts: [
        ...balances.accounts,
        { accountId: 9, name: 'Conta encerrada', type: 'CHECKING', active: false, includeInBalance: true, balance: '800.00', openingBalance: '0.00' },
      ],
    };
    const { el } = await setup(full, withInactive);
    const panel = el.querySelector('gef-balance-panel') as HTMLElement;
    expect(panel.querySelectorAll('[data-testid="account-balance"]')).toHaveLength(2);
    expect(panel.textContent).not.toContain('Conta encerrada');
    expect(panel.querySelector('[data-indicator="balance-total"] .financial-value')?.textContent).toContain('R$ 1.300,00');
  });

  it('não mostra conta ativa fora do Saldo Geral no painel e mantém o total do servidor', async () => {
    const withExcluded = {
      ...balances,
      accounts: [
        ...balances.accounts,
        { accountId: 12, name: 'Reserva oculta', type: 'CHECKING', active: true, includeInBalance: false, balance: '4500.00', openingBalance: '0.00' },
      ],
    };
    const { el } = await setup(full, withExcluded);
    const panel = el.querySelector('gef-balance-panel') as HTMLElement;
    expect(panel.querySelectorAll('[data-testid="account-balance"]')).toHaveLength(2);
    expect(panel.textContent).not.toContain('Reserva oculta');
    expect(panel.querySelector('[data-indicator="balance-total"] .financial-value')?.textContent).toContain('R$ 1.300,00');
  });

  it('o seletor de mês vem antes do painel de saldo e do "Neste mês"', async () => {
    const { el } = await setup(full);
    const order = (selector: string) => {
      const target = el.querySelector(selector);
      return target ? Array.from(el.querySelectorAll('*')).indexOf(target) : -1;
    };
    expect(el.querySelector('h1')?.textContent).toContain('Painel do mês');
    expect(order('h1')).toBeLessThan(order('gef-month-picker'));
    expect(order('gef-month-picker')).toBeLessThan(order('gef-balance-panel'));
    expect(order('gef-balance-panel')).toBeLessThan(order('#month-heading'));
    expect(el.querySelector('#month-heading')?.textContent).toContain('Neste mês');
  });

  it('A receber mostra o que falta entrar das receitas do mês, sempre visível', async () => {
    const { el } = await setup(full);
    expect(el.querySelector('[data-indicator="to-receive"]')?.textContent).toContain('R$ 2.000,00');
    expect(el.querySelector('[data-indicator="to-receive"]')?.textContent).toContain('A receber');
  });

  it('A receber fica zerado quando tudo já entrou', async () => {
    const { el } = await setup({ ...full, totalIncome: '100.00', totalReceived: '100.00' });
    expect(el.querySelector('[data-indicator="to-receive"] .financial-value')?.textContent).toContain('R$ 0,00');
  });

  it('o rótulo de A vencer passa a A pagar e os totais de receitas e despesas do mês vêm em destaque, antes dos indicadores', async () => {
    const { el } = await setup(full);
    expect(el.querySelector('[data-indicator="to-due"]')?.textContent).toContain('A pagar');
    const total = el.querySelector('[data-indicator="total-month"]') as HTMLElement;
    expect(total.classList.contains('gef-card')).toBe(true);
    expect(total.textContent).toContain('Despesas do mês');
    expect(total.querySelector('.financial-value')?.classList.contains('text-gefinc-danger')).toBe(true);
    const income = el.querySelector('[data-indicator="total-income"]') as HTMLElement;
    expect(income.textContent).toContain('Receitas do mês');
    expect(income.querySelector('.financial-value')?.classList.contains('text-gefinc-primary')).toBe(true);
    const toDue = el.querySelector('[data-indicator="to-due"]') as HTMLElement;
    expect(total.compareDocumentPosition(toDue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('falha no saldo mostra erro próprio e não apaga o painel do mês', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    ctx.flushReference();
    ctx.http.expectOne((r) => r.url === `${API}/dashboard`).flush(full);
    ctx.http.expectOne((r) => r.url === `${API}/balances`).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-testid="balances-error"]')?.textContent).toContain('erro inesperado');
    expect(el.querySelector('gef-balance-panel')).toBeNull();
    expect(el.querySelector('[data-indicator="paid"]')?.textContent).toContain('R$ 40,00');

    (el.querySelector('[data-testid="balances-error"] button') as HTMLButtonElement).click();
    ctx.http.expectOne((r) => r.url === `${API}/balances`).flush(balances);
    fixture.detectChanges();
    expect(el.querySelector('gef-balance-panel')).not.toBeNull();
    expect(el.querySelector('[data-testid="balances-error"]')).toBeNull();
  });

  it('falha no painel do mês não apaga o saldo', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    ctx.flushReference();
    ctx.http.expectOne((r) => r.url === `${API}/dashboard`).flush({}, { status: 500, statusText: 'Server Error' });
    ctx.http.expectOne((r) => r.url === `${API}/balances`).flush(balances);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('gef-balance-panel')).not.toBeNull();
    expect(el.querySelector('gef-error')).not.toBeNull();
  });

  it('mês só com receita não é vazio', async () => {
    const { el } = await setup({ ...full, totalMonth: '0.00', totalPaid: '0.00', totalToDue: '0.00', overdueTotal: '0.00', byCategory: [], byCard: [] });
    expect(el.querySelector('[data-indicator="to-receive"]')).not.toBeNull();
    expect(el.textContent).not.toContain('Sem lançamentos neste mês');
  });

  it('mês sem dados mostra o estado vazio com orientação', async () => {
    const { el } = await setup(emptyMonth);
    expect(el.textContent).toContain('Sem lançamentos neste mês');
    expect(el.querySelector('a[href="/transactions"]')).not.toBeNull();
    expect(el.querySelector('[data-indicator="to-due"]')).toBeNull();
    expect(el.querySelector('gef-balance-panel')).not.toBeNull();
  });

  it('sem gasto em cartão nem em crediário nenhum dos dois cards aparece', async () => {
    const { el } = await setup({ ...full, byCard: [] });
    expect(el.textContent).not.toContain('Distribuição por cartão');
    expect(el.textContent).not.toContain('Distribuição por crediário');
  });

  describe('distribuição por crediário', () => {
    const casasBahia = { id: 20, name: 'Casas Bahia', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 0 };
    const magalu = { id: 21, name: 'Magalu', type: 'STORE_CREDIT', icon: 'shopping-bag', active: true, version: 0 };

    async function withStoreCredit(body: object, accounts: object[] = [casasBahia, magalu]) {
      const ctx = configureHttpTesting();
      const fixture = TestBed.createComponent(DashboardPage);
      fixture.detectChanges();
      ctx.http.expectOne((r) => r.url === `${API}/accounts`).flush(accounts);
      ctx.http.expectOne((r) => r.url === `${API}/categories`).flush([]);
      ctx.http.expectOne((r) => r.url === `${API}/dashboard`).flush(body);
      ctx.http.expectOne((r) => r.method === 'GET' && r.url === `${API}/balances`).flush(balances);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('com 1 crediário mostra 100%, ícone e sem rodapé de total', async () => {
      const el = await withStoreCredit({
        ...full,
        byStoreCredit: [{ accountId: 20, name: 'Casas Bahia', amount: '250.00' }],
      });
      expect(el.textContent).toContain('Distribuição por crediário');
      const list = el.querySelector('[data-testid="store-credit-share"]') as HTMLElement;
      expect(list).not.toBeNull();
      expect(list.getAttribute('aria-label')).toBe('Legenda do gráfico por crediário');
      const rows = el.querySelectorAll('[data-testid="store-credit-share-row"]');
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain('Casas Bahia');
      expect(rows[0].textContent).toContain('R$ 250,00');
      expect(rows[0].textContent).toContain('100%');
      expect(rows[0].querySelector('svg')).not.toBeNull();
      expect(el.textContent).not.toContain('Total nos crediários');
    });

    it('com 2 crediários mostra barras proporcionais, rodapé Total nos crediários e respeita cor personalizada vs tom padrão', async () => {
      const el = await withStoreCredit(
        {
          ...full,
          byStoreCredit: [
            { accountId: 20, name: 'Casas Bahia', amount: '300.00' },
            { accountId: 21, name: 'Magalu', amount: '100.00' },
          ],
        },
        [{ ...casasBahia, colorHex: '#16A34A' }, magalu],
      );
      const rows = el.querySelectorAll('[data-testid="store-credit-share-row"]');
      expect(rows).toHaveLength(2);
      expect(rows[0].textContent).toContain('75%');
      expect(rows[1].textContent).toContain('25%');
      expect(el.textContent).toContain('Total nos crediários');
      expect(el.textContent).toContain('R$ 400,00');

      const tileCustom = rows[0].querySelector('.gef-account-tile') as HTMLElement;
      expect(tileCustom.dataset['color']).toBe('#16A34A');
      expect(tileCustom.style.backgroundColor).toBe('rgb(22, 163, 74)');

      const tileDefault = rows[1].querySelector('.gef-account-tile') as HTMLElement;
      expect(tileDefault.classList.contains('text-gefinc-secondary')).toBe(true);
      expect(tileDefault.style.backgroundColor).toBe('');
    });

    it('sem gastos em crediário ou quando byStoreCredit está ausente (cópia offline antiga) oculta o card e o de cartão ocupa a linha', async () => {
      const elEmpty = await withStoreCredit({ ...full, byStoreCredit: [] });
      expect(elEmpty.textContent).not.toContain('Distribuição por crediário');
      const cardTitle = [...elEmpty.querySelectorAll('h2')].find((h) => h.textContent?.trim() === 'Distribuição por cartão');
      expect(cardTitle?.parentElement?.classList.contains('lg:col-span-2')).toBe(true);
      expect(elEmpty.querySelector('[data-testid="store-credit-share"]')).toBeNull();

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      const elLegacy = await withStoreCredit(full); // sem propriedade byStoreCredit
      expect(elLegacy.textContent).not.toContain('Distribuição por crediário');
      expect(elLegacy.querySelector('[data-testid="store-credit-share"]')).toBeNull();
    });
  });

  describe('cor da conta nos cartões', () => {
    async function withAccounts(accounts: object[]) {
      const ctx = configureHttpTesting();
      const fixture = TestBed.createComponent(DashboardPage);
      fixture.detectChanges();
      ctx.http.expectOne((r) => r.url === `${API}/accounts`).flush(accounts);
      ctx.http.expectOne((r) => r.url === `${API}/categories`).flush([]);
      ctx.http.expectOne((r) => r.url === `${API}/dashboard`).flush(full);
      ctx.http.expectOne((r) => r.method === 'GET' && r.url === `${API}/balances`).flush(balances);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }
    const nubank = { id: 2, name: 'Nubank', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, icon: 'card', bankAccountId: 1, active: true, version: 0 };

    it('tile e barra do cartão usam a cor personalizada da conta, com o ícone na cor de contraste', async () => {
      const el = await withAccounts([{ ...nubank, colorHex: '#7C3AED' }]);
      const tile = el.querySelector('[data-testid="card-share-row"] .gef-account-tile') as HTMLElement;
      expect(tile.dataset['color']).toBe('#7C3AED');
      expect(tile.style.backgroundColor).toBe('rgb(124, 58, 237)');
      expect(tile.style.color).toBe('rgb(255, 255, 255)');
      const bar = el.querySelector('[data-testid="card-share-row"] [role="img"] > div') as HTMLElement;
      expect(bar.style.background).toBe('rgb(124, 58, 237)');
    });

    it('cartão sem cor (ou cópia local antiga sem colorHex) mantém o visual padrão e a cor da série', async () => {
      const el = await withAccounts([nubank]);
      const tile = el.querySelector('[data-testid="card-share-row"] .gef-account-tile') as HTMLElement;
      expect(tile.classList.contains('text-gefinc-accent')).toBe(true);
      expect(tile.style.backgroundColor).toBe('');
      const bar = el.querySelector('[data-testid="card-share-row"] [role="img"] > div') as HTMLElement;
      expect(bar.style.background).toBe('rgb(0, 180, 216)');
    });
  });

  it('erro mostra a mensagem com nova tentativa', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    ctx.flushReference();
    ctx.http.expectOne((r) => r.url === `${API}/dashboard`).flush({}, { status: 500, statusText: 'Server Error' });
    ctx.http.expectOne((r) => r.url === `${API}/balances`).flush(balances);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('erro inesperado');
  });

  it('o atalho do estado vazio usa o caminho de lançamentos configurado pelo app', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: APP_PATHS, useValue: { transactions: '/lancamentos', accounts: '/contas' } }] });
    const { el } = await setup(emptyMonth);
    expect(el.querySelector('a[href="/lancamentos"]')).not.toBeNull();
  });

  describe('aviso de aporte automático pulado', () => {
    const goalsRequest = (http: HttpTestingController) => http.expectOne((r) => r.url === `${API}/goals`);

    it('ao abrir o painel com aviso pendente, mostra o toast', async () => {
      const { http } = await setup(full);
      const request = goalsRequest(http);
      expect(request.request.params.get('status')).toBe('ACTIVE');
      request.flush({ items: [], skippedContributions: [{ goalId: 10, goalName: 'Reserva', count: 1, lastDate: '2026-12-01' }] });

      expect(TestBed.inject(NoticeService).toasts().map((t) => t.action?.label)).toEqual(['Ver metas']);
    });

    it('a falha ao buscar as metas não muda o painel', async () => {
      const { http, fixture, el } = await setup(full);
      goalsRequest(http).flush({}, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(el.querySelector('[data-indicator="paid"]')?.textContent).toContain('R$ 40,00');
      expect(el.querySelector('[role="alert"]')).toBeNull();
      expect(TestBed.inject(NoticeService).toasts()).toHaveLength(0);
    });

    it('saindo do painel antes da resposta, o toast não aparece em outra tela', async () => {
      const { http, fixture } = await setup(full);
      const request = goalsRequest(http);
      fixture.destroy();
      expect(request.cancelled).toBe(true);
    });

    const pending = { items: [], skippedContributions: [{ goalId: 10, goalName: 'Reserva', count: 1, lastDate: '2026-12-01' }] };

    async function changeData(http: HttpTestingController, fixture: ComponentFixture<DashboardPage>) {
      TestBed.inject(NoticeService).dataChangedCount.update((n) => n + 1);
      fixture.detectChanges();
      await fixture.whenStable();
      http.expectOne((r) => r.url === `${API}/dashboard`).flush(full);
      http.expectOne((r) => r.url === `${API}/balances`).flush(balances);
    }

    it('a cópia antiga sem aviso não perde o toast: a resposta nova o mostra uma única vez', async () => {
      const { http, fixture } = await setup(full);
      goalsRequest(http).flush({ items: [] });

      await changeData(http, fixture);
      goalsRequest(http).flush(pending);
      expect(TestBed.inject(NoticeService).toasts()).toHaveLength(1);

      await changeData(http, fixture);
      http.expectNone((r) => r.url === `${API}/goals`);
      expect(TestBed.inject(NoticeService).toasts()).toHaveLength(1);
    });

    it('saindo do painel depois da recarga, a busca das metas é cancelada', async () => {
      const { http, fixture } = await setup(full);
      goalsRequest(http).flush({ items: [] });
      await changeData(http, fixture);
      const request = goalsRequest(http);
      fixture.destroy();
      expect(request.cancelled).toBe(true);
    });
  });

  it('o seletor de mês é o primeiro elemento, acima do saldo e do painel do mês', async () => {
    const { el } = await setup(full);
    const section = el.querySelector('section') as HTMLElement;
    const children = Array.from(section.children);
    expect(children[0].tagName).toBe('HEADER');
    const headerChildren = Array.from(children[0].children);
    expect(headerChildren[0].tagName).toBe('H1');
    expect(headerChildren[1].tagName.toLowerCase()).toBe('gef-month-picker');
    expect(children[1].tagName.toLowerCase()).toBe('gef-balance-panel');
    expect(children[2].querySelector('#month-heading')?.textContent).toContain('Neste mês');
    expect(el.textContent).not.toContain('Gerenciar contas');
  });

  it('os quatro indicadores ficam compactos: duas colunas no celular, quatro a partir de sm, valor em title-md', async () => {
    const { el } = await setup(full);
    const grid = el.querySelector('[data-indicator="to-due"]')?.parentElement as HTMLElement;
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('sm:grid-cols-4');
    expect(grid.className).toContain('gap-2');
    for (const id of ['to-due', 'paid', 'overdue', 'to-receive']) {
      const tile = el.querySelector(`[data-indicator="${id}"]`) as HTMLElement;
      expect(tile.className).toContain('p-3');
      expect(tile.className).toContain('gef-kpi');
      expect(tile.querySelector('.financial-value')?.className).toContain('text-title-md');
    }
  });

  it('recarrega o painel e o saldo quando os dados mudam por fora da tela', async () => {
    const { http, fixture, el } = await setup(full);
    TestBed.inject(NoticeService).dataChanged();
    fixture.detectChanges();
    await fixture.whenStable();

    http.expectOne((r) => r.url === `${API}/dashboard`).flush(full);
    http.expectOne((r) => r.url === `${API}/balances`).flush({ ...balances, total: '1400.00' });
    fixture.detectChanges();
    expect(el.querySelector('[data-indicator="balance-total"]')?.textContent).toContain('R$ 1.400,00');
  });

  it('trocar o mês recarrega só o painel do mês; o saldo é global', async () => {
    const { http, fixture } = await setup(full);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Mês anterior"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    http.expectOne((r) => r.url === `${API}/dashboard`).flush(full);
    http.expectNone((r) => r.url === `${API}/balances`);
  });

  it('exibe o card de metas ativas quando goalsSummary está presente e omite quando ausente', async () => {
    const withGoals = {
      ...full,
      goalsSummary: {
        activeCount: 1,
        totalTarget: '10000.00',
        totalSaved: '4000.00',
        overallProgressPercent: 40,
        topGoals: [
          {
            id: 7,
            name: 'Reserva',
            icon: 'shield' as const,
            colorHex: '#16A34A',
            targetAmount: '10000.00',
            currentAmount: '4000.00',
            progressPercent: 40,
            targetDate: '2027-06-30',
            paceStatus: 'ON_TRACK' as const,
          },
        ],
      },
    };
    const { el } = await setup(withGoals);
    const card = el.querySelector('[data-testid="dashboard-goals"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('Metas e Reservas');
    expect(card?.textContent).toContain('Reserva');
    expect(card?.textContent).toContain('40%');
    expect(card?.querySelector('a[href="/goals"]')).not.toBeNull();
  });

  it('cada meta usa duas linhas: nome com o percentual; ritmo e valores embaixo (#79)', async () => {
    const goal = {
      id: 7,
      name: 'Reserva',
      icon: 'shield' as const,
      targetAmount: '100000.00',
      currentAmount: '125000.00',
      progressPercent: 125,
      targetDate: '2026-01-31',
      paceStatus: 'OVERDUE' as const,
    };
    const { el } = await setup({
      ...full,
      goalsSummary: {
        activeCount: 2,
        totalTarget: '200000.00',
        totalSaved: '175000.00',
        overallProgressPercent: 87,
        // a segunda não tem prazo, logo não tem ritmo
        topGoals: [goal, { ...goal, id: 8, currentAmount: '50000.00', progressPercent: 50, targetDate: null, paceStatus: null }],
      },
    });
    const lines = (id: number) => Array.from(el.querySelector(`[data-dashboard-goal="${id}"]`)?.children ?? []) as HTMLElement[];
    const text = (node: Element) => (node.textContent ?? '').replace(/\s+/g, ' ').trim();

    const [head, detail] = lines(7);
    const name = Array.from(head.children).find((c) => text(c) === 'Reserva') as HTMLElement;
    for (const css of ['min-w-0', 'flex-1', 'truncate']) {
      expect(name.classList).toContain(css);
    }
    expect(text(head)).toBe('Reserva 125%');
    expect(head.lastElementChild?.classList).toContain('shrink-0');
    expect(detail.classList).toContain('flex-wrap');
    expect(text(detail)).toBe('Prazo vencido R$ 125.000,00 / R$ 100.000,00');
    expect(detail.firstElementChild?.classList).toContain('text-gefinc-danger');
    expect(detail.lastElementChild?.classList).toContain('whitespace-nowrap');
    expect(detail.lastElementChild?.classList).toContain('ml-auto');

    const [, withoutPace] = lines(8);
    expect(text(withoutPace)).toBe('R$ 50.000,00 / R$ 100.000,00');
    expect(withoutPace.children).toHaveLength(1);
  });

  it('não quebra nem exibe card de metas quando goalsSummary está ausente (cache offline antigo)', async () => {
    const { el } = await setup(full);
    expect(el.querySelector('[data-testid="dashboard-goals"]')).toBeNull();
  });

  it('botão "Simular compra" substitui "Posso comprar?" e abre o simulador em sheet', async () => {
    const { http, fixture, el } = await setup(full);
    const btn = el.querySelector<HTMLButtonElement>('[data-testid="open-simulator-btn"]');
    expect(btn).not.toBeNull();
    expect(btn?.textContent?.trim()).toBe('Simular compra');
    expect(el.textContent).not.toContain('Posso comprar?');
    expect(el.querySelector('gef-purchase-simulator')).toBeNull();

    btn?.click();
    fixture.detectChanges();
    const blocks = await fixture.getDeferBlocks();
    await blocks[blocks.length - 1].render(DeferBlockState.Complete);
    fixture.detectChanges();
    http.match((r) => r.url === `${API}/accounts`).forEach((r) => r.flush([]));
    http.match((r) => r.url === `${API}/categories`).forEach((r) => r.flush([]));
    expect(el.querySelector('gef-purchase-simulator')).not.toBeNull();
  });
});
