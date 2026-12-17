import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { currentMonth } from '@gefinc/utils';
import { CLIENT_KIND } from '../api';
import { API, configureHttpTesting } from '../../testing/testbed';
import { type ExportContext, ExportSheet } from './export-sheet';
import { type ExportedFile, FILE_DELIVERY } from './file-delivery';

describe('ExportSheet', () => {
  const delivered: ExportedFile[] = [];
  let deliver: jest.Mock;

  beforeEach(() => {
    delivered.length = 0;
    deliver = jest.fn(async (file: ExportedFile) => {
      delivered.push(file);
    });
  });
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  function setup(context: ExportContext, client: 'web' | 'mobile' = 'web') {
    TestBed.configureTestingModule({ providers: [{ provide: FILE_DELIVERY, useValue: async () => ({ deliver }) }] });
    TestBed.overrideProvider(CLIENT_KIND, { useValue: client });
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(ExportSheet);
    fixture.componentRef.setInput('context', context);
    const done = jest.fn();
    const busy: boolean[] = [];
    fixture.componentInstance.done.subscribe(done);
    fixture.componentInstance.busyChange.subscribe((v) => busy.push(v));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const byId = <T extends HTMLElement = HTMLElement>(id: string) => el.querySelector<T>(`[data-testid="${id}"]`) as T;
    const choose = (id: string) => {
      byId<HTMLInputElement>(id).click();
      fixture.detectChanges();
    };
    const submit = () => {
      byId('export-submit').click();
      fixture.detectChanges();
    };
    const settle = async () => {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    };
    const request = (path: string) => ctx.http.expectOne((r) => r.url === `${API}/reports/${path}`);
    return { ...ctx, fixture, el, byId, choose, submit, settle, request, done, busy };
  }

  const filtered: ExportContext = {
    month: '2026-11',
    accountId: 1,
    categoryId: 10,
    kind: 'EXPENSE',
    status: 'PAID',
    holderType: 'PF',
    tagIds: [4],
    q: 'mercado',
  };

  it('exporta os lançamentos herdando todos os filtros da tela e entrega o arquivo', async () => {
    const t = setup(filtered);
    t.submit();

    const req = t.request('transactions.csv');
    const params = req.request.params;
    expect(params.get('month')).toBe('2026-11');
    expect(params.get('accountId')).toBe('1');
    expect(params.get('categoryId')).toBe('10');
    expect(params.get('kind')).toBe('EXPENSE');
    expect(params.get('status')).toBe('PAID');
    expect(params.get('holderType')).toBe('PF');
    expect(params.getAll('tagIds')).toEqual(['4']);
    expect(params.get('q')).toBe('mercado');
    expect(params.get('delimiter')).toBe('semicolon');
    req.flush(new Blob(['x']));
    await t.settle();

    expect(delivered).toHaveLength(1);
    expect(delivered[0].filename).toMatch(/^gefinc-lancamentos-.*\.csv$/);
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it('permite o separador internacional, o ano inteiro e o histórico completo', async () => {
    const t = setup({ month: '2026-11', holderType: 'PJ' });
    t.choose('export-delimiter-comma');
    t.choose('export-period-year');
    t.submit();
    const year = t.request('transactions.csv');
    expect(year.request.params.get('delimiter')).toBe('comma');
    expect(year.request.params.get('dateFrom')).toBe('2026-01-01');
    expect(year.request.params.get('dateTo')).toBe('2026-12-31');
    expect(year.request.params.has('month')).toBe(false);
    year.flush(new Blob(['x']));
    await t.settle();

    t.choose('export-format-categories');
    t.choose('export-period-all');
    t.submit();
    const all = t.request('categories.csv');
    expect(all.request.params.keys().sort()).toEqual(['delimiter', 'holderType']);
    all.flush(new Blob(['x']));
    await t.settle();
  });

  it('herda o intervalo de datas quando a tela filtra por período', () => {
    const t = setup({ month: null, dateFrom: '2026-10-05', dateTo: '2026-11-20' });
    expect(t.el.textContent).toContain('05/10/2026');
    t.submit();

    const req = t.request('transactions.csv');
    expect(req.request.params.get('dateFrom')).toBe('2026-10-05');
    expect(req.request.params.get('dateTo')).toBe('2026-11-20');
    expect(req.request.params.has('month')).toBe(false);
    req.flush(new Blob(['x']));
  });

  it('no PDF avisa os filtros que não se aplicam e que o recorte fica sem saldo e faturas', () => {
    const t = setup(filtered);
    t.choose('export-format-pdf');

    const notice = t.byId('export-ignored').textContent ?? '';
    expect(notice).toContain('natureza');
    expect(notice).toContain('status');
    expect(notice).toContain('busca');
    expect(t.el.textContent).toContain('sem saldo');
    expect(t.el.querySelector('[data-testid="export-delimiter-comma"]')).toBeNull();
    expect(t.el.querySelector('[data-testid="export-period-all"]')).toBeNull();
    t.submit();

    const req = t.request('summary.pdf');
    expect(req.request.params.keys().sort()).toEqual(['accountId', 'categoryId', 'holderType', 'month', 'tagIds']);
    req.flush(new Blob(['%PDF']));
  });

  it('abre no formato pedido e gera o relatório anual do ano da tela', () => {
    const t = setup({ month: '2025-03', format: 'pdf' });
    t.choose('export-period-year');
    t.submit();

    const req = t.request('summary.pdf');
    expect(req.request.params.get('year')).toBe('2025');
    expect(req.request.params.has('month')).toBe(false);
    req.flush(new Blob(['%PDF']));
  });

  it('sem mês na tela, o PDF mensal usa o mês atual', () => {
    const t = setup({ month: null, dateFrom: '2026-10-05', format: 'pdf' });
    expect(t.byId('export-ignored').textContent).toContain('intervalo de datas');
    t.submit();

    const req = t.request('summary.pdf');
    expect(req.request.params.get('month')).toBe(currentMonth());
    req.flush(new Blob(['%PDF']));
  });

  it('nas transferências envia só o que se aplica e diz o que ficou de fora', () => {
    const t = setup(filtered);
    t.choose('export-format-transfers');

    const notice = t.byId('export-ignored').textContent ?? '';
    for (const name of ['natureza', 'status', 'categoria', 'tags', 'busca']) {
      expect(notice).toContain(name);
    }
    t.submit();

    const req = t.request('transfers.csv');
    expect(req.request.params.keys().sort()).toEqual(['accountId', 'delimiter', 'holderType', 'month']);
    req.flush(new Blob(['x']));
  });

  it('enquanto gera mostra o carregamento e ignora o segundo toque', async () => {
    const t = setup({ month: '2026-11' });
    t.submit();
    t.submit();

    const button = t.byId<HTMLButtonElement>('export-submit');
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Gerando');
    expect(t.busy).toEqual([true]);

    t.request('transactions.csv').flush(new Blob(['x']));
    await t.settle();
    expect(t.busy).toEqual([true, false]);
  });

  it('mostra a mensagem do servidor, que chega como blob, e permite tentar de novo', async () => {
    const t = setup({ month: '2026-11' });
    t.submit();
    t.request('transactions.csv').flush(new Blob([JSON.stringify({ code: 'TOO_MANY_REQUESTS' })]), {
      status: 429,
      statusText: 'Too Many Requests',
    });
    await t.settle();
    await t.settle();

    const alert = t.byId('export-error');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('Muitas solicitações');
    expect(t.byId<HTMLButtonElement>('export-submit').disabled).toBe(false);
    expect(delivered).toHaveLength(0);
    expect(t.done).not.toHaveBeenCalled();
  });

  it.each([
    [
      'TOO_MANY_REQUESTS',
      'Muitas exportações seguidas. Aguarde um instante e tente novamente.',
      'Muitas exportações seguidas. Aguarde um instante e tente novamente.',
    ],
    ['EXPORT_BUSY', 'detalhe do servidor', 'O servidor está ocupado gerando outras exportações.'],
    ['EXPORT_IN_PROGRESS', 'detalhe do servidor', 'Você já tem uma exportação em andamento.'],
  ])('a recusa %s, com corpo em blob, mostra a mensagem própria', async (code, detail, expected) => {
    const t = setup({ month: '2026-11' });
    t.submit();
    t.request('transactions.csv').flush(new Blob([JSON.stringify({ code, detail })]), {
      status: 429,
      statusText: 'Too Many Requests',
    });
    await t.settle();
    await t.settle();

    expect(t.byId('export-error').textContent).toContain(expected);
    expect(t.byId<HTMLButtonElement>('export-submit').disabled).toBe(false);
  });

  it('sem conexão diz que exportar precisa de internet e não grava nada', async () => {
    const t = setup({ month: '2026-11' });
    t.submit();
    t.request('transactions.csv').error(new ProgressEvent('error'), { status: 0 });
    await t.settle();

    expect(t.byId('export-error').textContent).toContain('Exportar precisa de conexão');
    expect(deliver).not.toHaveBeenCalled();
  });

  it('falha ao salvar o arquivo vira aviso', async () => {
    deliver.mockRejectedValueOnce(new Error('disco cheio'));
    const t = setup({ month: '2026-11' });
    t.submit();
    t.request('transactions.csv').flush(new Blob(['x']));
    await t.settle();

    expect(t.byId('export-error').textContent).toContain('Não foi possível salvar o arquivo');
    expect(t.done).not.toHaveBeenCalled();
  });

  it('só no aplicativo avisa que alterações não enviadas ficam de fora', () => {
    expect(setup({ month: '2026-11' }, 'mobile').el.textContent).toContain('ainda não enviadas');
    TestBed.resetTestingModule();
    expect(setup({ month: '2026-11' }).el.textContent).not.toContain('ainda não enviadas');
  });
});
