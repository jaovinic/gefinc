const created: { type: string; data: { labels: string[]; datasets: { data: number[]; backgroundColor: string[] }[] }; options?: unknown; destroyed: boolean; updated: number }[] = [];

jest.mock('chart.js', () => {
  class Chart {
    static register = jest.fn();
    data: unknown;
    options: unknown;
    record: (typeof created)[number];
    constructor(_canvas: unknown, config: { type: string; data: (typeof created)[number]['data']; options?: unknown }) {
      this.record = { type: config.type, data: config.data, options: config.options, destroyed: false, updated: 0 };
      this.data = config.data;
      this.options = config.options;
      created.push(this.record);
    }
    update() {
      this.record.updated++;
      this.record.data = this.data as (typeof created)[number]['data'];
      this.record.options = this.options;
    }
    destroy() {
      this.record.destroyed = true;
    }
  }
  return {
    Chart,
    DoughnutController: {},
    ArcElement: {},
    BarController: {},
    BarElement: {},
    CategoryScale: {},
    LinearScale: {},
    LineController: {},
    LineElement: {},
    PointElement: {},
    Filler: {},
    Tooltip: {},
    Legend: {},
  };
});

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CardBars } from './card-bars';
import { CashflowChart, type CashflowChartPoint } from './cashflow-chart';
import { CategoryDonut } from './category-donut';
import { ChartSlice } from './chart-slice';
import { HistoryChart } from './history-chart';

const slices: ChartSlice[] = [
  { label: 'Alimentação', value: '240.50', color: '#F97316' },
  { label: 'Lazer', value: '40.00', color: '#EC4899' },
];

@Component({
  imports: [CategoryDonut, CardBars],
  template: `<gef-category-donut [slices]="data()" /><gef-card-bars [slices]="data()" />`,
})
class Host {
  data = signal<ChartSlice[]>(slices);
}

describe('gráficos', () => {
  beforeEach(() => (created.length = 0));

  it('a rosca usa os valores e as cores recebidos', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(created.map((c) => c.type)).toEqual(['doughnut']);
    expect(created[0].data.labels).toEqual(['Alimentação', 'Lazer']);
    expect(created[0].data.datasets[0].data).toEqual([240.5, 40]);
    expect(created[0].data.datasets[0].backgroundColor).toEqual(['#F97316', '#EC4899']);
  });

  it('mostra legenda acessível com os valores em reais e descrição para leitores de tela', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[aria-label="Legenda do gráfico por categoria"]')?.textContent).toContain('R$ 240,50');
    expect(el.querySelector('canvas[role="img"]')?.getAttribute('aria-label')).toContain('Gastos por categoria: Alimentação R$ 240,50');
  });

  it('a legenda mostra o percentual de cada fatia (pista além da cor) e as raízes são de bloco', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    const percents = Array.from(el.querySelectorAll('[data-testid="slice-percent"]')).map((p) => p.textContent?.trim());
    expect(percents).toEqual(['86%', '14%']);
    expect(el.querySelector('gef-category-donut')?.className).toContain('block');
    expect(el.querySelector('gef-card-bars')?.className).toContain('block');
    expect(el.querySelector('gef-category-donut')?.className).toContain('@container');

    fixture.componentInstance.data.set([
      { label: 'Moradia', value: '1000.00', color: '#8B5CF6' },
      { label: 'Compras', value: '1.00', color: '#16A34A' },
    ]);
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('[data-testid="slice-percent"]')).map((p) => p.textContent?.trim())).toEqual(['100%', '<1%']);
  });

  it('a legenda quebra pela largura do cartão (container query), não pela da tela', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    const wrapper = el.querySelector('gef-category-donut > div') as HTMLElement;
    expect(wrapper.classList.contains('@lg:flex-row')).toBe(true);
    expect(wrapper.classList.contains('sm:flex-row')).toBe(false);
    expect((el.querySelector('[aria-label="Legenda do gráfico por categoria"]') as HTMLElement).classList.contains('min-w-0')).toBe(true);
  });

  it('atualiza o gráfico existente quando os dados mudam e o destrói ao sair', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.componentInstance.data.set([{ label: 'Moradia', value: '100.00', color: '#8B5CF6' }]);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(created).toHaveLength(1); // não recria
    expect(created[0].updated).toBe(1);
    expect(created[0].data.datasets[0].data).toEqual([100]);

    fixture.destroy();
    expect(created.every((c) => c.destroyed)).toBe(true);
  });
});

describe('distribuição por cartão (barras em HTML)', () => {
  function render(data: ChartSlice[]) {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.data.set(data);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('com um só cartão mostra 100% e nenhuma linha de total', () => {
    const el = render([{ label: 'Nubank', value: '320.50', color: '#7c3aed', icon: 'card-gold' }]);
    const rows = el.querySelectorAll('[data-testid="card-share-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Nubank');
    expect(rows[0].textContent).toContain('R$ 320,50');
    expect(rows[0].textContent).toContain('100%');
    expect(el.textContent).not.toContain('Total nos cartões');
  });

  it('com vários cartões mostra a participação de cada um e o total', () => {
    const el = render([
      { label: 'Nubank', value: '300.00', color: '#7c3aed' },
      { label: 'Inter', value: '100.00', color: '#00b4d8' },
    ]);
    const text = Array.from(el.querySelectorAll('[data-testid="card-share-row"]')).map((r) => r.textContent);
    expect(text[0]).toContain('75%');
    expect(text[1]).toContain('25%');
    expect(el.textContent).toContain('Total nos cartões');
    expect(el.textContent).toContain('R$ 400,00');
    const bars = el.querySelectorAll<HTMLElement>('li [role="img"] > div');
    expect(bars[0].style.width).toBe('75%');
  });

  it('com a cor da conta, o tile é preenchido com ela (ícone na cor de contraste) e a barra a usa no lugar da cor da série', () => {
    const el = render([
      { label: 'Nubank', value: '300.00', color: '#00b4d8', colorHex: '#7c3aed' },
      { label: 'Inter', value: '100.00', color: '#7c3aed', colorHex: '#EA580C' },
      { label: 'Sem cor', value: '50.00', color: '#00e599', colorHex: null },
    ]);
    const tiles = Array.from(el.querySelectorAll<HTMLElement>('.gef-account-tile'));
    expect(tiles[0].dataset['color']).toBe('#7C3AED');
    expect(tiles[0].style.backgroundColor).toBe('rgb(124, 58, 237)');
    expect(tiles[0].style.color).toBe('rgb(255, 255, 255)');
    expect(tiles[0].classList.contains('text-gefinc-accent')).toBe(false);
    // laranja: o ícone escuro é o de maior contraste
    expect(tiles[1].style.color).toBe('rgb(9, 13, 22)');
    expect(tiles[2].classList.contains('text-gefinc-accent')).toBe(true);
    expect(tiles[2].style.backgroundColor).toBe('');
    const bars = el.querySelectorAll<HTMLElement>('li [role="img"] > div');
    expect(bars[0].style.background).toBe('rgb(124, 58, 237)');
    expect(bars[1].style.background).toBe('rgb(234, 88, 12)');
    expect(bars[2].style.background).toBe('rgb(0, 229, 153)');
  });

  it('colorHex malformado é ignorado (visual padrão)', () => {
    const el = render([{ label: 'Nubank', value: '10.00', color: '#7c3aed', colorHex: 'roxo' }]);
    const tile = el.querySelector('.gef-account-tile') as HTMLElement;
    expect(tile.classList.contains('text-gefinc-accent')).toBe(true);
    expect(tile.style.backgroundColor).toBe('');
  });

  it('cada barra tem descrição para leitores de tela', () => {
    const el = render([{ label: 'Nubank', value: '10.00', color: '#7c3aed' }]);
    expect(el.querySelector('li [role="img"]')?.getAttribute('aria-label')).toBe('Nubank: 100% do total em cartões');
  });

  it('permite customizar textos, ícone padrão, tom do tile e testId (ex.: crediário)', () => {
    @Component({
      imports: [CardBars],
      template: `
        <gef-card-bars
          [slices]="slices"
          listLabel="Legenda do gráfico por crediário"
          totalLabel="Total nos crediários"
          barAriaSuffix="do total em crediários"
          defaultIcon="shopping-bag"
          defaultTileTone="text-gefinc-secondary"
          testId="store-credit-share"
        />
      `,
    })
    class StoreCreditHost {
      slices: ChartSlice[] = [
        { label: 'Casas Bahia', value: '300.00', color: '#00b4d8' },
        { label: 'Magalu', value: '100.00', color: '#7c3aed' },
      ];
    }

    const fixture = TestBed.createComponent(StoreCreditHost);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const list = el.querySelector('ul[data-testid="store-credit-share"]') as HTMLElement;
    expect(list).not.toBeNull();
    expect(list.getAttribute('aria-label')).toBe('Legenda do gráfico por crediário');
    const rows = el.querySelectorAll('[data-testid="store-credit-share-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.gef-account-tile')?.classList.contains('text-gefinc-secondary')).toBe(true);
    expect(rows[0].querySelector('li [role="img"], [role="img"]')?.getAttribute('aria-label')).toBe(
      'Casas Bahia: 75% do total em crediários',
    );
    expect(el.textContent).toContain('Total nos crediários');
    expect(el.textContent).toContain('R$ 400,00');
  });

  it('CashflowChart renderiza duas séries quando comparisonPoints é fornecido', async () => {
    @Component({
      imports: [CashflowChart],
      template: `
        <gef-cashflow-chart
          [points]="before"
          [comparisonPoints]="after"
          baselineLabel="Antes"
          comparisonLabel="Depois"
        />
      `,
    })
    class ComparisonHost {
      before: CashflowChartPoint[] = [
        { label: 'nov/26', value: 1000 },
        { label: 'dez/26', value: 1500 },
      ];
      after: CashflowChartPoint[] = [
        { label: 'nov/26', value: 500 },
        { label: 'dez/26', value: -200 },
      ];
    }

    created.length = 0;
    const fixture = TestBed.createComponent(ComparisonHost);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(created).toHaveLength(1);
    expect(created[0].type).toBe('line');
    expect(created[0].data.datasets).toHaveLength(2);
    expect(created[0].data.datasets[0].data).toEqual([1000, 1500]);
    expect(created[0].data.datasets[1].data).toEqual([500, -200]);

    const canvas = (fixture.nativeElement as HTMLElement).querySelector('canvas');
    expect(canvas?.getAttribute('aria-label')).toContain('Depois');
    expect(canvas?.getAttribute('aria-label')).toContain('-R$ 200,00');
  });
});

interface HistoryOptions {
  plugins: { tooltip: { callbacks: { label: (ctx: { dataset: { label?: string }; parsed: { y: number } }) => string } } };
  scales: {
    x: { ticks: { autoSkip: boolean; maxTicksLimit: number; callback?: (value: number) => string | string[] } };
    y: { ticks: { callback: (value: number) => string } };
  };
}

function monthsFrom(start: string, count: number) {
  const [year, month] = start.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => ({
    month: new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 7),
    income: '10000.00',
    expense: '1500.00',
    net: '8500.00',
  }));
}

describe('evolução histórica', () => {
  beforeEach(() => (created.length = 0));

  async function render(compact: boolean, points = monthsFrom('2026-07', 6)) {
    const fixture = TestBed.createComponent(HistoryChart);
    fixture.componentRef.setInput('points', points);
    fixture.componentRef.setInput('compact', compact);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, chart: created[0], options: created[0].options as HistoryOptions };
  }

  it('no celular rotula os 6 meses, em duas linhas com o ano', async () => {
    const { options } = await render(true);
    const x = options.scales.x.ticks;

    expect(x.autoSkip).toBe(false);
    expect([0, 1, 2, 3, 4, 5].map((i) => x.callback?.(i))).toEqual(
      ['jul', 'ago', 'set', 'out', 'nov', 'dez'].map((m) => [m, '26']),
    );
  });

  it('no celular com 12 meses deixa o gráfico pular rótulos para não sobrepor', async () => {
    const { options } = await render(true, monthsFrom('2026-01', 12));

    expect(options.scales.x.ticks.autoSkip).toBe(true);
    expect(options.scales.x.ticks.maxTicksLimit).toBe(6);
  });

  it('na virada de ano cada rótulo diz o seu ano', async () => {
    const { options } = await render(true, monthsFrom('2026-12', 2));

    expect(options.scales.x.ticks.callback?.(0)).toEqual(['dez', '26']);
    expect(options.scales.x.ticks.callback?.(1)).toEqual(['jan', '27']);
  });

  it('no celular abrevia os valores do eixo', async () => {
    const { options } = await render(true);
    const y = options.scales.y.ticks.callback;

    expect(y(0)).toMatch(/^R\$\s0$/);
    expect(y(1500)).toMatch(/^R\$\s1,5\smil$/);
    expect(y(10000)).toMatch(/^R\$\s10\smil$/);
    expect(y(-10000)).toMatch(/^-R\$\s10\smil$/);
  });

  it('o rótulo completo continua nos dados, no tooltip e na descrição', async () => {
    const { fixture, chart, options } = await render(true);

    expect(chart.data.labels[0]).toBe('jul/2026');
    expect(options.plugins.tooltip.callbacks.label({ dataset: { label: 'Receitas' }, parsed: { y: 10000 } })).toMatch(
      /^Receitas: R\$\s10\.000,00$/,
    );
    expect((fixture.nativeElement as HTMLElement).querySelector('canvas')?.getAttribute('aria-label')).toContain('dez/2026');
  });

  it('em telas largas mantém o mês por extenso e a moeda completa, inclusive ao voltar do celular', async () => {
    const { fixture, chart } = await render(true);
    fixture.componentRef.setInput('compact', false);
    fixture.detectChanges();
    await fixture.whenStable();
    const options = chart.options as HistoryOptions;

    expect(options.scales.x.ticks.callback).toBeUndefined();
    expect(options.scales.x.ticks.autoSkip).toBe(true);
    expect(options.scales.x.ticks.maxTicksLimit).toBe(12);
    expect(chart.data.labels[0]).toBe('jul/2026');
    expect(options.scales.y.ticks.callback(10000)).toMatch(/^R\$\s10\.000,00$/);
  });
});
