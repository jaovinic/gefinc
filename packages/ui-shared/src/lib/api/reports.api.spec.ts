import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { todayIso } from '@gefinc/utils';
import type { ExportedFile } from '../export/file-delivery';
import { API_BASE_URL } from './api.tokens';
import { toProblem } from './problem';
import { ReportsApi } from './reports.api';

describe('ReportsApi', () => {
  let http: HttpTestingController;
  let api: ReportsApi;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api/v1' }],
    });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(ReportsApi);
  });
  afterEach(() => http.verify());

  const csv = () => new Blob(['a;b'], { type: 'text/csv' });
  const request = (path: string) => http.expectOne((r) => r.method === 'GET' && r.url === `/api/v1/reports/${path}`);

  it('pede os lançamentos como blob com todos os filtros e as tags repetidas', () => {
    let file: ExportedFile | undefined;
    api
      .transactionsCsv(
        { month: '2026-11', accountId: 3, categoryId: 10, kind: 'EXPENSE', status: 'PAID', holderType: 'PJ', tagIds: [4, 5], q: 'mercado' },
        'comma',
      )
      .subscribe((f) => (file = f));

    const req = request('transactions.csv');
    expect(req.request.responseType).toBe('blob');
    const params = req.request.params;
    expect(params.get('month')).toBe('2026-11');
    expect(params.get('accountId')).toBe('3');
    expect(params.get('categoryId')).toBe('10');
    expect(params.get('kind')).toBe('EXPENSE');
    expect(params.get('status')).toBe('PAID');
    expect(params.get('holderType')).toBe('PJ');
    expect(params.getAll('tagIds')).toEqual(['4', '5']);
    expect(params.get('q')).toBe('mercado');
    expect(params.get('delimiter')).toBe('comma');
    const body = csv();
    req.flush(body, { headers: { 'Content-Disposition': 'attachment; filename="gefinc-lancamentos-2026-11-10.csv"' } });

    expect(file).toEqual({ blob: body, filename: 'gefinc-lancamentos-2026-11-10.csv' });
  });

  it('omite filtros vazios e usa um nome próprio quando o cabeçalho não vem', () => {
    let file: ExportedFile | undefined;
    api.categoriesCsv({ dateFrom: '2026-01-01', dateTo: '2026-12-31', tagIds: [], q: '', holderType: null }, 'semicolon').subscribe((f) => (file = f));

    const req = request('categories.csv');
    expect(req.request.params.keys().sort()).toEqual(['dateFrom', 'dateTo', 'delimiter']);
    req.flush(csv());

    expect(file?.filename).toBe(`gefinc-categorias-${todayIso()}.csv`);
  });

  it('não aceita caminho no nome vindo do servidor', () => {
    let file: ExportedFile | undefined;
    api.transactionsCsv({}, 'semicolon').subscribe((f) => (file = f));
    request('transactions.csv').flush(csv(), { headers: { 'Content-Disposition': 'attachment; filename="../../x.csv"' } });

    expect(file?.filename).toBe(`gefinc-lancamentos-${todayIso()}.csv`);
  });

  it('nas transferências envia só período, conta, titular e separador', () => {
    api
      .transfersCsv({ month: '2026-11', accountId: 3, holderType: 'PF', categoryId: 10, status: 'PAID', q: 'x', tagIds: [1] }, 'semicolon')
      .subscribe();

    const req = request('transfers.csv');
    expect(req.request.params.keys().sort()).toEqual(['accountId', 'delimiter', 'holderType', 'month']);
    req.flush(csv());
  });

  it('no PDF envia o ano ou o mês com titular, conta, categoria e tags', () => {
    let file: ExportedFile | undefined;
    api.summaryPdf({ year: 2025, holderType: 'PJ', accountId: 1, categoryId: 2, tagIds: [7] }).subscribe((f) => (file = f));

    const req = request('summary.pdf');
    expect(req.request.params.keys().sort()).toEqual(['accountId', 'categoryId', 'holderType', 'tagIds', 'year']);
    expect(req.request.params.get('year')).toBe('2025');
    req.flush(new Blob(['%PDF']));

    expect(file?.filename).toBe('gefinc-relatorio-2025.pdf');
  });

  it('transforma o erro que chega como blob no problema do contrato', async () => {
    const failure = new Promise<unknown>((resolve) => api.summaryPdf({ month: '2026-11' }).subscribe({ error: resolve }));
    request('summary.pdf').flush(
      new Blob([JSON.stringify({ code: 'TOO_MANY_REQUESTS', detail: 'Aguarde.', status: 429 })], { type: 'application/problem+json' }),
      { status: 429, statusText: 'Too Many Requests' },
    );

    const error = await failure;
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(toProblem(error)).toMatchObject({ status: 429, code: 'TOO_MANY_REQUESTS', detail: 'Aguarde.' });
  });

  it('erro em blob que não é JSON e falta de rede continuam sendo erros HTTP', async () => {
    const proxy = new Promise<unknown>((resolve) => api.transactionsCsv({}, 'semicolon').subscribe({ error: resolve }));
    request('transactions.csv').flush(new Blob(['<html>']), { status: 502, statusText: 'Bad Gateway' });
    expect(toProblem(await proxy)).toMatchObject({ status: 502, code: null });

    const offline = new Promise<unknown>((resolve) => api.transactionsCsv({}, 'semicolon').subscribe({ error: resolve }));
    request('transactions.csv').error(new ProgressEvent('error'), { status: 0 });
    expect(toProblem(await offline).status).toBe(0);
  });
});
