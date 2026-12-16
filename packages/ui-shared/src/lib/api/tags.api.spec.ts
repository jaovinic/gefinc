import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from './api.tokens';
import { TagsApi } from './tags.api';

describe('TagsApi', () => {
  let api: TagsApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: 'http://api.test' }],
    });
    api = TestBed.inject(TagsApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lista, cria, edita e exclui tags', () => {
    api.list().subscribe();
    http.expectOne('http://api.test/tags').flush([]);

    api.create({ name: 'viagem', colorHex: '#3B82F6' }).subscribe();
    const createReq = http.expectOne('http://api.test/tags');
    expect(createReq.request.method).toBe('POST');
    expect(createReq.request.body).toEqual({ name: 'viagem', colorHex: '#3B82F6' });
    createReq.flush({ id: 1, name: 'viagem', colorHex: '#3B82F6' });

    api.update(1, { name: 'viagem-ferias' }).subscribe();
    const patchReq = http.expectOne('http://api.test/tags/1');
    expect(patchReq.request.method).toBe('PATCH');
    patchReq.flush({ id: 1, name: 'viagem-ferias', colorHex: '#3B82F6' });

    api.remove(1).subscribe();
    const delReq = http.expectOne('http://api.test/tags/1');
    expect(delReq.request.method).toBe('DELETE');
    delReq.flush(null);
  });

  it('serializa múltiplos tagIds no resumo consolidado', () => {
    api.summary({ month: '2026-11', tagIds: [1, 2], holderType: 'PF' }).subscribe();
    const req = http.expectOne((r) => r.url === 'http://api.test/tags/summary');
    expect(req.request.params.get('month')).toBe('2026-11');
    expect(req.request.params.get('holderType')).toBe('PF');
    expect(req.request.params.getAll('tagIds')).toEqual(['1', '2']);
    req.flush({ items: [], incomeTotal: '0.00', expenseTotal: '0.00', balance: '0.00', transactionCount: 0 });
  });
});
