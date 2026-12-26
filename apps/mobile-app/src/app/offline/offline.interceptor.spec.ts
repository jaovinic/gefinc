import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ADMIN_ERROR_CODES } from '@gefinc/core-models';
import { API_BASE_URL, NoticeService, ReferenceData } from '@gefinc/ui-shared';
import { todayIso } from '@gefinc/utils';
import { BACKGROUND_READ_MAX_MS, FRESH_READ_MAX_WAIT_MS, offlineInterceptor } from './offline.interceptor';
import { BackgroundReads } from './background-reads';
import { CacheStore } from './cache-store';
import { NetworkStatus } from './network-status';
import { OfflineState } from './offline-state';
import { BYPASS_OFFLINE } from './offline-context';
import { PendingOp, PendingQueue } from './pending-queue';
import { UserScope } from './user-scope';

const API = 'http://api.test/api/v1';

describe('offlineInterceptor', () => {
  const online = signal(true);
  const ops = signal<PendingOp[]>([]);
  const cache = { put: jest.fn(async () => undefined), get: jest.fn(async (): Promise<{ value: unknown; syncedAt: Date } | null> => null) };
  const queue = {
    ops,
    enqueue: jest.fn(async (input: Omit<PendingOp, 'id' | 'state' | 'createdAt' | 'method' | 'schema'> & { method?: PendingOp['method'] }) => {
      const op = { ...input, method: input.method ?? 'POST', schema: 2, id: 'op-1', state: 'PENDING' as const, createdAt: 1 } as PendingOp;
      ops.update((list) => [...list, op]);
      return op;
    }),
    hasLive: jest.fn((entity: { type: string; id: number }) =>
      ops().some((o) => o.state !== 'REJECTED' && o.entity?.type === entity.type && o.entity.id === entity.id),
    ),
  };
  const reference = {
    accounts: signal([{ id: 1, name: 'Itaú', type: 'CHECKING', active: true, version: 0 }]),
    categories: signal([{ id: 10, name: 'Alimentação', type: 'EXPENSE', colorHex: '#F97316' }]),
    tags: signal([{ id: 7, name: 'Viagem', colorHex: '#3B82F6' }]),
  };
  let http: HttpClient;
  let backend: HttpTestingController;
  let state: OfflineState;
  let userId: string | null;

  beforeEach(() => {
    online.set(true);
    userId = 'user-1';
    ops.set([]);
    cache.put.mockClear();
    cache.get.mockReset().mockResolvedValue(null);
    queue.enqueue.mockClear();
    queue.hasLive.mockClear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineInterceptor])),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: API },
        { provide: CacheStore, useValue: cache },
        { provide: PendingQueue, useValue: queue },
        { provide: NetworkStatus, useValue: { online } },
        { provide: ReferenceData, useValue: reference },
        { provide: UserScope, useValue: { id: () => userId } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    state = TestBed.inject(OfflineState);
  });
  afterEach(() => backend.verify());

  it('GET com sucesso guarda a resposta na cópia local e marca os dados como atuais', async () => {
    const result = new Promise((resolve) => http.get(`${API}/accounts?includeInactive=true`).subscribe(resolve));
    backend.expectOne(`${API}/accounts?includeInactive=true`).flush([{ id: 1 }]);

    expect(await result).toEqual([{ id: 1 }]);
    expect(cache.put).toHaveBeenCalledWith(`${API}/accounts?includeInactive=true`, [{ id: 1 }]);
    expect(state.staleSince()).toBeNull();
  });

  it('GET sem rede responde com a cópia local e informa a data da última sincronização', async () => {
    const syncedAt = new Date('2026-11-09T20:00:00Z');
    cache.get.mockResolvedValue({ value: [{ id: 1 }], syncedAt });
    const result = new Promise((resolve) => http.get(`${API}/accounts`).subscribe(resolve));

    backend.expectOne(`${API}/accounts`).error(new ProgressEvent('error'), { status: 0 });

    expect(await result).toEqual([{ id: 1 }]);
    expect(state.staleSince()).toEqual(syncedAt);
  });

  it('GET com falha de rede e sem cópia local devolve OFFLINE_NO_DATA (sem dados salvos), não o aviso de "ação"', async () => {
    const result = new Promise<unknown>((resolve) => http.get(`${API}/dashboard?month=2026-11`).subscribe({ error: resolve }));

    backend.expectOne(`${API}/dashboard?month=2026-11`).error(new ProgressEvent('error'), { status: 0 });

    expect(await result).toMatchObject({
      status: 0,
      error: { code: 'OFFLINE_NO_DATA', detail: 'Sem conexão e sem dados salvos desta tela' },
    });
  });

  it('GET com o aparelho desconectado e sem cópia local devolve OFFLINE_NO_DATA, sem tentar a rede', async () => {
    online.set(false);
    const result = new Promise<unknown>((resolve) => http.get(`${API}/dashboard?month=2026-11`).subscribe({ error: resolve }));

    backend.expectNone(`${API}/dashboard?month=2026-11`);

    expect(await result).toMatchObject({ status: 0, error: { code: 'OFFLINE_NO_DATA' } });
  });

  it('leitura que prepara uma alteração (impacto da exclusão, uso, registro a editar) sem cópia continua dizendo que a AÇÃO precisa de conexão', async () => {
    online.set(false);
    for (const path of ['/transaction-groups/3/impact', '/accounts/1/usage', '/categories/2/usage', '/transaction-groups/3', '/transactions/9', '/transfers/4']) {
      const error = await new Promise<{ error: { code: string } }>((resolve) => http.get(`${API}${path}`).subscribe({ error: resolve }));
      expect(error.error.code).toBe('OFFLINE_REQUIRES_CONNECTION');
    }
    backend.verify();
  });

  describe('conectado sem internet (a rede não responde)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('com cópia local, depois de 3 s sem resposta responde com a cópia (marcada como antiga) e mantém o pedido vivo', async () => {
      const syncedAt = new Date('2026-11-09T20:00:00Z');
      cache.get.mockResolvedValue({ value: [{ id: 1 }], syncedAt });
      const received = jest.fn();
      const completed = jest.fn();
      http.get(`${API}/accounts`).subscribe({ next: received, complete: completed });

      await jest.advanceTimersByTimeAsync(2_999);
      expect(received).not.toHaveBeenCalled();
      expect(cache.get).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(2);

      expect(received).toHaveBeenCalledWith([{ id: 1 }]);
      expect(completed).toHaveBeenCalled();
      expect(state.staleSince()).toEqual(syncedAt);
      const request = backend.expectOne(`${API}/accounts`);
      expect(request.cancelled).toBe(false);
      request.flush([{ id: 1 }]);
    });

    describe('resposta tardia (depois de a cópia local já ter respondido)', () => {
      const syncedAt = new Date('2026-11-09T20:00:00Z');
      let notices: NoticeService;
      beforeEach(() => {
        notices = TestBed.inject(NoticeService);
        cache.get.mockResolvedValue({ value: [{ id: 1 }], syncedAt });
      });

      async function slowRead(url = `${API}/accounts`) {
        const received = jest.fn();
        http.get(url).subscribe(received);
        await jest.advanceTimersByTimeAsync(3_001);
        return received;
      }

      it('renova a cópia local, marca os dados como atuais e avisa as telas, sem emitir uma segunda resposta ao mesmo pedido', async () => {
        const received = await slowRead();
        expect(state.staleSince()).toEqual(syncedAt);

        backend.expectOne(`${API}/accounts`).flush([{ id: 1 }, { id: 2 }]);
        await jest.advanceTimersByTimeAsync(0);

        expect(received).toHaveBeenCalledTimes(1);
        expect(received).toHaveBeenCalledWith([{ id: 1 }]);
        expect(cache.put).toHaveBeenCalledWith(`${API}/accounts`, [{ id: 1 }, { id: 2 }]);
        expect(state.staleSince()).toBeNull();
        expect(notices.dataChangedCount()).toBe(1);
      });

      it('se a resposta tardia for igual à cópia, renova sem pedir às telas que recarreguem (evita laço)', async () => {
        await slowRead();

        backend.expectOne(`${API}/accounts`).flush([{ id: 1 }]);
        await jest.advanceTimersByTimeAsync(0);

        expect(cache.put).toHaveBeenCalledTimes(1);
        expect(state.staleSince()).toBeNull();
        expect(notices.dataChangedCount()).toBe(0);
      });

      it('mantém no máximo um pedido pendente por endereço: o segundo que perde para a cópia é cancelado', async () => {
        await slowRead();
        const second = jest.fn();
        http.get(`${API}/accounts`).subscribe(second);
        await jest.advanceTimersByTimeAsync(3_001);

        expect(second).toHaveBeenCalledWith([{ id: 1 }]);
        const requests = backend.match(`${API}/accounts`);
        expect(requests.map((r) => r.cancelled)).toEqual([false, true]);
        requests[0].flush([{ id: 1 }]);
      });

      it('endereços diferentes têm cada um o seu pedido pendente', async () => {
        await slowRead(`${API}/accounts`);
        await slowRead(`${API}/categories`);

        const requests = backend.match(() => true);
        expect(requests.map((r) => r.cancelled)).toEqual([false, false]);
        requests.forEach((r) => r.flush([{ id: 1 }]));
      });

      it('encerrar a sessão cancela os pedidos pendentes e nada é gravado', async () => {
        await slowRead();
        const request = backend.expectOne(`${API}/accounts`);

        TestBed.inject(BackgroundReads).cancelAll();

        expect(request.cancelled).toBe(true);
        expect(cache.put).not.toHaveBeenCalled();
        expect(notices.dataChangedCount()).toBe(0);
      });

      it('se o usuário mudou antes de a resposta chegar, ela não é gravada na cópia do outro nem marca os dados como atuais ou avisa as telas', async () => {
        await slowRead();
        userId = 'user-2';

        backend.expectOne(`${API}/accounts`).flush([{ id: 9 }]);
        await jest.advanceTimersByTimeAsync(0);

        expect(cache.put).not.toHaveBeenCalled();
        expect(state.staleSince()).toEqual(syncedAt);
        expect(notices.dataChangedCount()).toBe(0);
      });

      it('abandona o pedido que passa de um minuto em segundo plano', async () => {
        await slowRead();
        const request = backend.expectOne(`${API}/accounts`);

        await jest.advanceTimersByTimeAsync(BACKGROUND_READ_MAX_MS - 100);
        expect(request.cancelled).toBe(false);
        await jest.advanceTimersByTimeAsync(200);

        expect(request.cancelled).toBe(true);
        // Liberado o endereço, um novo pedido que perca para a cópia volta a ficar vivo.
        const again = jest.fn();
        http.get(`${API}/accounts`).subscribe(again);
        await jest.advanceTimersByTimeAsync(3_001);
        const next = backend.expectOne(`${API}/accounts`);
        expect(next.cancelled).toBe(false);
        next.flush([{ id: 1 }]);
      });

      it('erro do servidor na resposta tardia é ignorado: a tela segue com a cópia, sem aviso nem exceção', async () => {
        const received = await slowRead();

        backend.expectOne(`${API}/accounts`).flush({}, { status: 500, statusText: 'Server Error' });
        await jest.advanceTimersByTimeAsync(10);

        expect(received).toHaveBeenCalledTimes(1);
        expect(cache.put).not.toHaveBeenCalled();
        expect(notices.dataChangedCount()).toBe(0);
        expect(state.staleSince()).toEqual(syncedAt);
      });

      it('falha de rede na resposta tardia é ignorada', async () => {
        const received = await slowRead();

        backend.expectOne(`${API}/accounts`).error(new ProgressEvent('error'), { status: 0 });
        await jest.advanceTimersByTimeAsync(10);

        expect(received).toHaveBeenCalledTimes(1);
        expect(notices.dataChangedCount()).toBe(0);
      });

      it('falha ao gravar a cópia da resposta tardia não vira exceção nem aviso', async () => {
        await slowRead();
        cache.put.mockRejectedValueOnce(new Error('disco cheio'));

        backend.expectOne(`${API}/accounts`).flush([{ id: 2 }]);
        await jest.advanceTimersByTimeAsync(10);

        expect(notices.dataChangedCount()).toBe(0);
      });
    });

    it('se a cópia local não puder ser lida (falha do armazenamento), segue aguardando a rede sem estourar exceção', async () => {
      cache.get.mockRejectedValue(new Error('IndexedDB indisponível'));
      const received = jest.fn();
      const failed = jest.fn();
      http.get(`${API}/accounts`).subscribe({ next: received, error: failed });

      await jest.advanceTimersByTimeAsync(30_000);
      const request = backend.expectOne(`${API}/accounts`);
      expect(request.cancelled).toBe(false);
      expect(received).not.toHaveBeenCalled();
      expect(failed).not.toHaveBeenCalled();
      request.flush(['nova']);

      expect(received).toHaveBeenCalledWith(['nova']);
    });

    it('sem cópia local, não desiste da rede: aguarda a resposta normalmente, por mais lenta que seja', async () => {
      cache.get.mockResolvedValue(null);
      const received = jest.fn();
      const failed = jest.fn();
      http.get(`${API}/dashboard?month=2026-11`).subscribe({ next: received, error: failed });

      await jest.advanceTimersByTimeAsync(30_000);
      const request = backend.expectOne(`${API}/dashboard?month=2026-11`);
      expect(request.cancelled).toBe(false);
      expect(failed).not.toHaveBeenCalled();
      request.flush({ ok: true });

      expect(received).toHaveBeenCalledWith({ ok: true });
      expect(state.staleSince()).toBeNull();
    });

    it('resposta que chega antes dos 3 s vale: não consulta nem usa a cópia', async () => {
      cache.get.mockResolvedValue({ value: ['velha'], syncedAt: new Date() });
      const received = jest.fn();
      http.get(`${API}/accounts`).subscribe(received);

      await jest.advanceTimersByTimeAsync(1_000);
      backend.expectOne(`${API}/accounts`).flush(['nova']);
      await jest.advanceTimersByTimeAsync(10_000);

      expect(received).toHaveBeenCalledTimes(1);
      expect(received).toHaveBeenCalledWith(['nova']);
      expect(cache.get).not.toHaveBeenCalled();
      expect(state.staleSince()).toBeNull();
    });

    it('escrita lenta não é cancelada nem enfileirada: o limite de 3 s vale só para leitura', async () => {
      cache.get.mockResolvedValue({ value: ['velha'], syncedAt: new Date() });
      const received = jest.fn();
      http.post(`${API}/transactions/9/pay`, { paymentDate: '2026-11-10' }).subscribe(received);

      await jest.advanceTimersByTimeAsync(20_000);
      const request = backend.expectOne(`${API}/transactions/9/pay`);
      expect(request.cancelled).toBe(false);
      request.flush({ id: 9 });

      expect(received).toHaveBeenCalledWith({ id: 9 });
      expect(queue.enqueue).not.toHaveBeenCalled();
    });
  });

  it('erro do servidor (5xx) não é trocado pela cópia local', async () => {
    cache.get.mockResolvedValue({ value: [], syncedAt: new Date() });
    const result = new Promise<unknown>((resolve) => http.get(`${API}/accounts`).subscribe({ error: resolve }));

    backend.expectOne(`${API}/accounts`).flush({}, { status: 500, statusText: 'Server Error' });

    expect(await result).toMatchObject({ status: 500 });
    expect(cache.get).not.toHaveBeenCalled();
  });

  it('não mexe em chamadas de autenticação, de fora da API ou marcadas para ignorar', async () => {
    http.get(`${API}/auth/refresh`).subscribe();
    http.get('http://outro.site/x').subscribe();
    http.get(`${API}/accounts`, { context: new HttpContext().set(BYPASS_OFFLINE, true) }).subscribe();
    backend.expectOne(`${API}/auth/refresh`).flush({});
    backend.expectOne('http://outro.site/x').flush({});
    backend.expectOne(`${API}/accounts`).flush([]);
    await Promise.resolve();

    expect(cache.put).not.toHaveBeenCalled();
  });

  it('arquivo exportado (blob) nunca vai para a cópia local nem é servido dela', async () => {
    cache.get.mockResolvedValue({ value: 'cópia antiga', syncedAt: new Date('2026-11-09T20:00:00Z') });
    const result = new Promise((resolve) => http.get(`${API}/reports/transactions.csv`, { responseType: 'blob' }).subscribe(resolve));
    const file = new Blob(['a;b']);
    backend.expectOne(`${API}/reports/transactions.csv`).flush(file);
    expect(await result).toBe(file);

    online.set(false);
    const failure = new Promise<{ status: number }>((resolve) =>
      http.get(`${API}/reports/summary.pdf?month=2026-11`, { responseType: 'blob' }).subscribe({ error: resolve }),
    );
    backend.expectOne(`${API}/reports/summary.pdf?month=2026-11`).error(new ProgressEvent('error'), { status: 0 });

    expect((await failure).status).toBe(0);
    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.put).not.toHaveBeenCalled();
  });

  describe('operações permitidas sem conexão (criar lançamento, pagar, desfazer)', () => {
    it('sem conexão enfileira na hora, sem tentar a rede, e responde como aceito', async () => {
      online.set(false);
      const result = await new Promise<unknown>((resolve) =>
        http.post(`${API}/transaction-groups`, { description: 'Mercado', totalAmount: '10.00' }, { observe: 'response' }).subscribe(resolve),
      );

      backend.expectNone(`${API}/transaction-groups`);
      expect(queue.enqueue).toHaveBeenCalledWith({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: 'CREATE_GROUP', method: 'POST', path: '/transaction-groups',
        body: { description: 'Mercado', totalAmount: '10.00' }, label: 'Mercado',
      });
      expect(result).toMatchObject({ status: 202 });
    });

    it('lançamento parcelado entra na fila com o sufixo das parcelas no rótulo', async () => {
      online.set(false);
      http.post(`${API}/transaction-groups`, { description: 'Geladeira', recurrenceType: 'INSTALLMENT', totalAmount: '1000.00', totalInstallments: 10 }).subscribe();
      await new Promise((r) => setTimeout(r, 0));

      expect(queue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'CREATE_GROUP', label: 'Geladeira · 10x' }));
    });

    it('pagar e desfazer sem conexão entram na fila com o corpo certo', async () => {
      online.set(false);
      http.post(`${API}/transactions/9/pay`, { paymentDate: '2026-11-10' }).subscribe();
      http.post(`${API}/transactions/9/unpay`, null).subscribe();
      await new Promise((r) => setTimeout(r, 0));

      expect(queue.enqueue).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ kind: 'PAY', path: '/transactions/9/pay', body: { paymentDate: '2026-11-10' }, entity: { type: 'TRANSACTION', id: 9 } }),
      );
      expect(queue.enqueue).toHaveBeenNthCalledWith(2, expect.objectContaining({ kind: 'UNPAY', path: '/transactions/9/unpay', body: null }));
    });

    it('com conexão envia normalmente, sempre com chave de idempotência', async () => {
      const ok = new Promise((resolve) => http.post(`${API}/transactions/9/pay`, { paymentDate: '2026-11-10' }).subscribe(resolve));
      const request = backend.expectOne(`${API}/transactions/9/pay`);
      expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
      request.flush({ id: 9 });

      expect(await ok).toEqual({ id: 9 });
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('se a rede cair no meio do envio, enfileira com a MESMA chave: o servidor pode já ter registrado e o reenvio não duplica', async () => {
      const dropped = new Promise((resolve) => http.post(`${API}/transactions/8/pay`, { paymentDate: '2026-11-10' }, { observe: 'response' }).subscribe(resolve));
      const request = backend.expectOne(`${API}/transactions/8/pay`);
      const key = request.request.headers.get('Idempotency-Key');
      request.error(new ProgressEvent('error'), { status: 0 });

      expect(await dropped).toMatchObject({ status: 202 });
      expect(queue.enqueue).toHaveBeenCalledTimes(1);
      expect(queue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ id: key, kind: 'PAY' }));
    });

    it.each([502, 504])('%s no meio do envio enfileira com a MESMA chave, como na rede caída', async (status) => {
      const queued = new Promise((resolve) => http.post(`${API}/transactions/8/pay`, { paymentDate: '2026-11-10' }, { observe: 'response' }).subscribe(resolve));
      const request = backend.expectOne(`${API}/transactions/8/pay`);
      const key = request.request.headers.get('Idempotency-Key');
      request.flush('', { status, statusText: 'Bad Gateway' });

      expect(await queued).toMatchObject({ status: 202 });
      expect(queue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ id: key, kind: 'PAY', attempted: true }));
    });

    it('avisa que houve alteração (para reagendar os lembretes) quando a operação é enviada ou enfileirada', async () => {
      const before = state.mutationCount();
      http.post(`${API}/transactions/9/pay`, { paymentDate: '2026-11-10' }).subscribe();
      backend.expectOne(`${API}/transactions/9/pay`).flush({ id: 9 });
      expect(state.mutationCount()).toBe(before + 1);

      online.set(false);
      http.post(`${API}/transactions/8/unpay`, null).subscribe();
      await new Promise((r) => setTimeout(r, 0));
      expect(state.mutationCount()).toBe(before + 2);
    });

    it('recusa do servidor com conexão não é enfileirada', async () => {
      const result = new Promise<unknown>((resolve) => http.post(`${API}/transactions/9/pay`, {}).subscribe({ error: resolve }));
      backend.expectOne(`${API}/transactions/9/pay`).flush({ code: 'CONFLICT' }, { status: 409, statusText: 'Conflict' });

      expect(await result).toMatchObject({ status: 409 });
      expect(queue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('manutenção (503 com code=MAINTENANCE)', () => {
    const maintenance = { code: ADMIN_ERROR_CODES.maintenance };
    const refuse = (request: ReturnType<HttpTestingController['expectOne']>, body: unknown = maintenance, status = 503) =>
      request.flush(body, { status, statusText: 'Refused' });

    it.each([
      ['CREATE_GROUP', 'POST', '/transaction-groups', {}],
      ['PAY', 'POST', '/transactions/8/pay', {}],
      ['DELETE_GROUP', 'DELETE', '/transaction-groups/5?confirm=true', null],
    ])('%s é enfileirada com a MESMA chave, sem marcar como tentada, e responde como aceito', async (kind, method, path, body) => {
      const result = new Promise((resolve) => http.request(method, `${API}${path}`, { body, observe: 'response' }).subscribe(resolve));
      const request = backend.expectOne(`${API}${path}`);
      const key = request.request.headers.get('Idempotency-Key');
      refuse(request);

      expect(await result).toMatchObject({ status: 202 });
      expect(queue.enqueue).toHaveBeenCalledTimes(1);
      const arg = queue.enqueue.mock.calls[0][0] as Record<string, unknown>;
      expect(arg).toMatchObject({ id: key, kind });
      expect(arg['attempted']).not.toBe(true);
      expect(state.lastQueueReason()).toBe('maintenance');
      expect(state.queuedCount()).toBe(1);
    });

    it.each([
      ['503 sem code', { detail: 'x' }, 503],
      ['503 de outro code', { code: 'OTHER' }, 503],
      ['500', maintenance, 500],
      ['422', { code: 'VALIDATION' }, 422],
      ['409', { code: 'CONFLICT' }, 409],
    ])('%s é relançado e nada entra na fila', async (_name, body, status) => {
      const result = new Promise((resolve) => http.post(`${API}/transaction-groups`, {}).subscribe({ error: resolve }));
      refuse(backend.expectOne(`${API}/transaction-groups`), body, status);

      expect(await result).toMatchObject({ status });
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('transferência recusada por manutenção é relançada (sem fila)', async () => {
      const result = new Promise((resolve) => http.post(`${API}/transfers`, {}).subscribe({ error: resolve }));
      refuse(backend.expectOne(`${API}/transfers`));

      expect(await result).toMatchObject({ status: 503 });
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('GET em manutenção com cópia local devolve a cópia, marcada como antiga', async () => {
      const syncedAt = new Date('2026-11-09T20:00:00Z');
      cache.get.mockResolvedValue({ value: [{ id: 1 }], syncedAt });
      const result = new Promise((resolve) => http.get(`${API}/accounts`).subscribe(resolve));
      refuse(backend.expectOne(`${API}/accounts`));

      expect(await result).toEqual([{ id: 1 }]);
      expect(state.staleSince()).toEqual(syncedAt);
    });

    it('GET em manutenção sem cópia local relança o 503 original', async () => {
      const result = new Promise((resolve) => http.get(`${API}/accounts`).subscribe({ error: resolve }));
      refuse(backend.expectOne(`${API}/accounts`));

      expect(await result).toMatchObject({ status: 503, error: maintenance });
    });

    it('operação da mesma entidade já na fila entra atrás, sem ir à rede', async () => {
      http.post(`${API}/transactions/8/pay`, {}).subscribe();
      refuse(backend.expectOne(`${API}/transactions/8/pay`));
      await new Promise((r) => setTimeout(r, 0));

      http.post(`${API}/transactions/8/unpay`, null).subscribe();
      await new Promise((r) => setTimeout(r, 0));
      backend.expectNone(`${API}/transactions/8/unpay`);
      expect(queue.enqueue).toHaveBeenCalledTimes(2);
    });
  });

  it('as demais alterações sem conexão avisam que precisam de conexão, sem enviar nada', async () => {
    online.set(false);
    for (const call of [
      () => http.put(`${API}/accounts/1`, {}),
      () => http.patch(`${API}/accounts/1`, {}),
      () => http.delete(`${API}/accounts/1`),
      () => http.delete(`${API}/categories/2`),
      () => http.post(`${API}/accounts/2/invoices/2026-11/payments`, {}),
      () => http.post(`${API}/categories`, {}),
      () => http.post(`${API}/transfers`, {}),
      () => http.put(`${API}/transfers/4`, {}),
      () => http.delete(`${API}/transfers/4`),
      () => http.post(`${API}/goals/10/contributions`, {}),
      () => http.delete(`${API}/goals/10/contributions/5`),
      () => http.post(`${API}/transaction-groups/3/amount-changes`, {}),
      () => http.post(`${API}/transaction-groups/3/amount-changes`, { fromMonth: '2026-11', categoryId: 10 }),
      () => http.post(`${API}/transaction-groups/3/end`, {}),
      () => http.patch(`${API}/transactions/9/other`, {}),
      () => http.delete(`${API}/transactions/9`),
    ]) {
      const error = await new Promise<{ status: number; error: { code: string } }>((resolve) =>
        call().subscribe({ error: resolve }),
      );
      expect(error.error.code).toBe('OFFLINE_REQUIRES_CONNECTION');
    }
    backend.verify();
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  describe('transferências entre contas (exigem conexão, sem fila)', () => {
    const transfer = { id: 4, fromAccountId: 1, toAccountId: 2, amount: '50.00', transferDate: '2026-11-10', scheduled: false, version: 0 };

    it('com conexão, criar, editar e excluir vão direto ao servidor com a chave de idempotência da tela e nada entra na fila', async () => {
      const key = '0b9d8c3a-9d5e-4f4f-9a3c-2f7a1d6e5b10';
      const headers = { 'Idempotency-Key': key };

      http.post(`${API}/transfers`, {}, { headers }).subscribe();
      const created = backend.expectOne(`${API}/transfers`);
      expect(created.request.headers.get('Idempotency-Key')).toBe(key);
      created.flush(transfer);

      http.put(`${API}/transfers/4`, {}, { headers }).subscribe();
      backend.expectOne((r) => r.method === 'PUT' && r.url === `${API}/transfers/4`).flush(transfer);

      http.delete(`${API}/transfers/4`, { headers }).subscribe();
      backend.expectOne((r) => r.method === 'DELETE' && r.url === `${API}/transfers/4`).flush(null, { status: 204, statusText: 'No Content' });

      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('depois de uma escrita online, a leitura seguinte de saldos e da lista vai à rede e renova a cópia local (não serve a antiga)', async () => {
      cache.get.mockResolvedValue({ value: { total: '100.00' }, syncedAt: new Date('2026-11-09T20:00:00Z') });
      http.post(`${API}/transfers`, {}).subscribe();
      backend.expectOne(`${API}/transfers`).flush(transfer);

      const balances = new Promise((resolve) => http.get(`${API}/balances`).subscribe(resolve));
      backend.expectOne(`${API}/balances`).flush({ total: '100.00', accounts: [{ accountId: 1, balance: '50.00' }] });
      const list = new Promise((resolve) => http.get(`${API}/transfers?month=2026-11&page=0&size=25`).subscribe(resolve));
      backend.expectOne(`${API}/transfers?month=2026-11&page=0&size=25`).flush({ content: [transfer], page: 0, size: 25, totalElements: 1 });

      expect(await balances).toMatchObject({ accounts: [{ balance: '50.00' }] });
      expect(await list).toMatchObject({ totalElements: 1 });
      expect(cache.put).toHaveBeenCalledWith(`${API}/balances`, expect.objectContaining({ accounts: [{ accountId: 1, balance: '50.00' }] }));
      expect(cache.put).toHaveBeenCalledWith(`${API}/transfers?month=2026-11&page=0&size=25`, expect.objectContaining({ totalElements: 1 }));
      expect(state.staleSince()).toBeNull();
    });

    it('sem conexão, a lista do mês vem da cópia local, mas criar, editar e excluir pedem conexão', async () => {
      cache.get.mockResolvedValue({ value: { content: [transfer], page: 0, size: 25, totalElements: 1 }, syncedAt: new Date('2026-11-09T20:00:00Z') });
      online.set(false);

      const list = await new Promise((resolve) => http.get(`${API}/transfers?month=2026-11&page=0&size=25`).subscribe(resolve));
      expect(list).toMatchObject({ totalElements: 1 });

      for (const call of [() => http.post(`${API}/transfers`, {}), () => http.put(`${API}/transfers/4`, {}), () => http.delete(`${API}/transfers/4`)]) {
        const error = await new Promise<{ error: { code: string } }>((resolve) => call().subscribe({ error: resolve }));
        expect(error.error.code).toBe('OFFLINE_REQUIRES_CONNECTION');
      }
      backend.verify();
    });
  });

  describe('metas (exigem conexão, sem fila)', () => {
    const goals = { activeCount: 1, totalTarget: '100.00', totalSaved: '10.00', totalRemaining: '90.00', overallProgressPercent: 10, items: [{ id: 10, name: 'Reserva', version: 0 }] };

    it('com conexão, aportar, resgatar e excluir uma movimentação vão direto ao servidor, com a chave de idempotência, e nada entra na fila', () => {
      const headers = { 'Idempotency-Key': '0b9d8c3a-9d5e-4f4f-9a3c-2f7a1d6e5b10' };

      http.post(`${API}/goals/10/contributions`, { amount: '10.00', accountId: 1 }, { headers }).subscribe();
      const created = backend.expectOne(`${API}/goals/10/contributions`);
      expect(created.request.headers.get('Idempotency-Key')).toBe(headers['Idempotency-Key']);
      created.flush({ id: 5 });

      http.delete(`${API}/goals/10/contributions/5`, { headers }).subscribe();
      const removed = backend.expectOne((r) => r.method === 'DELETE' && r.url === `${API}/goals/10/contributions/5`);
      expect(removed.request.headers.get('Idempotency-Key')).toBe(headers['Idempotency-Key']);
      removed.flush(null, { status: 204, statusText: 'No Content' });

      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('sem conexão, a lista vem da cópia local (mesmo sem os campos novos), mas aportar, resgatar e excluir pedem conexão', async () => {
      cache.get.mockResolvedValue({ value: goals, syncedAt: new Date('2026-11-09T20:00:00Z') });
      online.set(false);

      const list = await new Promise((resolve) => http.get(`${API}/goals?status=ACTIVE`).subscribe(resolve));
      expect(list).toMatchObject({ activeCount: 1 });

      for (const call of [
        () => http.post(`${API}/goals/10/contributions`, {}),
        () => http.delete(`${API}/goals/10/contributions/5`),
        () => http.delete(`${API}/goals/10`),
      ]) {
        const error = await new Promise<{ error: { code: string } }>((resolve) => call().subscribe({ error: resolve }));
        expect(error.error.code).toBe('OFFLINE_REQUIRES_CONNECTION');
      }
      backend.verify();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('ligar, pausar e remover o aporte automático vão direto ao servidor com conexão', () => {
      http.put(`${API}/goals/10/auto-contribution`, { accountId: 1 }).subscribe();
      backend.expectOne((r) => r.method === 'PUT' && r.url === `${API}/goals/10/auto-contribution`).flush({ id: 10 });

      http.delete(`${API}/goals/10/auto-contribution`).subscribe();
      backend
        .expectOne((r) => r.method === 'DELETE' && r.url === `${API}/goals/10/auto-contribution`)
        .flush(null, { status: 204, statusText: 'No Content' });

      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('sem conexão, ligar, pausar e remover o aporte automático são recusados e não entram na fila', async () => {
      online.set(false);

      for (const call of [
        () => http.put(`${API}/goals/10/auto-contribution`, { accountId: 1, active: false }),
        () => http.delete(`${API}/goals/10/auto-contribution`),
      ]) {
        const error = await new Promise<{ error: { code: string } }>((resolve) => call().subscribe({ error: resolve }));
        expect(error.error.code).toBe('OFFLINE_REQUIRES_CONNECTION');
      }
      backend.verify();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('descartar o aviso de aporte pulado vai direto ao servidor com conexão; sem ela é recusado, sem fila', async () => {
      const url = `${API}/goals/10/skipped-contributions/dismiss`;
      http.post(url, { through: '2026-12-01' }).subscribe();
      backend.expectOne(url).flush(null, { status: 204, statusText: 'No Content' });

      online.set(false);
      const error = await new Promise<{ error: { code: string } }>((resolve) =>
        http.post(url, { through: '2026-12-01' }).subscribe({ error: resolve }),
      );

      expect(error.error.code).toBe('OFFLINE_REQUIRES_CONNECTION');
      backend.verify();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('editar e excluir (fase B)', () => {
    const settle = () => new Promise((r) => setTimeout(r, 0));

    it('editar lançamento sem conexão entra na fila como PATCH, com a entidade, e responde como aceito', async () => {
      online.set(false);
      const result = await new Promise<unknown>((resolve) =>
        http.patch(`${API}/transactions/9`, { amount: '175.50', dueDate: '2026-12-02', version: 3 }, { observe: 'response' }).subscribe(resolve),
      );

      backend.expectNone(`${API}/transactions/9`);
      expect(queue.enqueue).toHaveBeenCalledWith({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        kind: 'EDIT_TX',
        method: 'PATCH',
        path: '/transactions/9',
        body: { amount: '175.50', dueDate: '2026-12-02', version: 3 },
        entity: { type: 'TRANSACTION', id: 9 },
        label: expect.stringContaining('Editar lançamento 9'),
      });
      expect(queue.enqueue.mock.calls[0][0].label).toContain('175,50');
      expect(queue.enqueue.mock.calls[0][0].label).toContain('02/12/2026');
      expect(result).toMatchObject({ status: 202 });
    });

    it('trocar a categoria sem conexão entra na fila, com o nome dela no rótulo', async () => {
      online.set(false);
      await new Promise<unknown>((resolve) =>
        http.patch(`${API}/transactions/9`, { categoryId: 10, version: 3 }, { observe: 'response' }).subscribe(resolve),
      );

      expect(queue.enqueue.mock.calls[0][0]).toMatchObject({ kind: 'EDIT_TX', body: { categoryId: 10, version: 3 } });
      expect(queue.enqueue.mock.calls[0][0].label).toBe('Editar lançamento 9 (categoria "Alimentação")');
    });

    it('editar descrição sem conexão inclui a descrição no rótulo da fila', async () => {
      online.set(false);
      await new Promise<unknown>((resolve) =>
        http.patch(`${API}/transactions/9`, { description: 'Mercado Novo', version: 3 }, { observe: 'response' }).subscribe(resolve),
      );
      expect(queue.enqueue.mock.calls[0][0].label).toContain('descrição "Mercado Novo"');
    });

    it('editar o grupo (PUT) e excluir o grupo (DELETE) sem conexão entram na fila; o ?confirm=true segue no caminho enviado', async () => {
      online.set(false);
      http.put(`${API}/transaction-groups/4`, { description: 'Supermercado', categoryId: 10, version: 1 }).subscribe();
      http.delete(`${API}/transaction-groups/4`, { params: { confirm: true } }).subscribe();
      await settle();

      expect(queue.enqueue).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ kind: 'EDIT_GROUP', method: 'PUT', path: '/transaction-groups/4', entity: { type: 'GROUP', id: 4 } }),
      );
      expect(queue.enqueue).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ kind: 'DELETE_GROUP', method: 'DELETE', path: '/transaction-groups/4?confirm=true', body: null, entity: { type: 'GROUP', id: 4 } }),
      );
    });

    it('com conexão envia normalmente com a chave de idempotência (PATCH, PUT e DELETE)', async () => {
      http.patch(`${API}/transactions/9`, { amount: '1.00', version: 0 }).subscribe();
      http.put(`${API}/transaction-groups/4`, { description: 'x', categoryId: 1, version: 0 }).subscribe();
      http.delete(`${API}/transaction-groups/4`, { params: { confirm: true } }).subscribe();

      const patch = backend.expectOne(`${API}/transactions/9`);
      const put = backend.expectOne(`${API}/transaction-groups/4`);
      const del = backend.expectOne(`${API}/transaction-groups/4?confirm=true`);
      for (const request of [patch, put, del]) {
        expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
        request.flush({});
      }
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('se a rede cair no meio da edição, enfileira com a MESMA chave e marcada como já tentada (a resposta pode ter se perdido)', async () => {
      const dropped = new Promise((resolve) => http.patch(`${API}/transactions/9`, { amount: '1.00', version: 3 }, { observe: 'response' }).subscribe(resolve));
      const request = backend.expectOne(`${API}/transactions/9`);
      const key = request.request.headers.get('Idempotency-Key');
      request.error(new ProgressEvent('error'), { status: 0 });

      expect(await dropped).toMatchObject({ status: 202 });
      expect(queue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ id: key, kind: 'EDIT_TX', attempted: true }));
    });

    it('já havendo operação do mesmo lançamento esperando na fila, a nova não passa na frente pela rede: entra na fila mesmo com conexão', async () => {
      ops.set([
        { id: 'p', kind: 'PAY', method: 'POST', path: '/transactions/9/pay', body: {}, createdAt: 1, state: 'PENDING', label: 'Pagar', entity: { type: 'TRANSACTION', id: 9 }, schema: 2 },
      ]);
      const queuedBefore = state.queuedCount();

      const result = await new Promise<unknown>((resolve) => http.patch(`${API}/transactions/9`, { amount: '1.00', version: 3 }, { observe: 'response' }).subscribe(resolve));

      backend.expectNone(`${API}/transactions/9`);
      expect(result).toMatchObject({ status: 202 });
      expect(queue.enqueue).toHaveBeenCalledTimes(1);
      expect(state.queuedCount()).toBe(queuedBefore + 1);
    });

    it('editar outro lançamento não é afetado por operações de um diferente', async () => {
      ops.set([
        { id: 'p', kind: 'PAY', method: 'POST', path: '/transactions/8/pay', body: {}, createdAt: 1, state: 'PENDING', label: 'Pagar', entity: { type: 'TRANSACTION', id: 8 }, schema: 2 },
      ]);

      http.patch(`${API}/transactions/9`, { amount: '1.00', version: 3 }).subscribe();

      backend.expectOne(`${API}/transactions/9`).flush({});
    });

    it('a edição enfileirada aparece na lista por cima da cópia local, marcada como pendente', async () => {
      online.set(false);
      ops.set([
        { id: 'e', kind: 'EDIT_TX', method: 'PATCH', path: '/transactions/5', body: { amount: '99.00', dueDate: '2026-11-20', version: 0 }, createdAt: 1, state: 'PENDING', label: 'Editar', entity: { type: 'TRANSACTION', id: 5 }, schema: 2 },
      ]);
      cache.get.mockResolvedValue({
        value: { content: [{ id: 5, groupId: 50, accountId: 1, categoryId: 10, description: 'Luz', recurrenceType: 'VARIABLE', installmentNumber: 1, totalInstallments: 1, amount: '90.50', dueDate: '2026-11-15', status: 'PENDING', overdue: false, version: 0 }], page: 0, size: 25, totalElements: 1 },
        syncedAt: new Date(),
      });

      const page = await new Promise<{ content: { amount: string; dueDate: string }[] }>((resolve) => http.get<never>(`${API}/transactions?month=2026-11`).subscribe(resolve as never));

      expect(page.content[0]).toMatchObject({ amount: '99.00', dueDate: '2026-11-20' });
    });
  });

  describe('cópia anterior à última escrita no servidor (rede lenta)', () => {
    const LIST = `${API}/transactions?month=2026-11`;
    const INVOICE = `${API}/accounts/2/invoices/2026-11`;
    const OLD = { content: [{ id: 5, description: 'Antigo' }], page: 0, size: 25, totalElements: 1 };
    const NEW = { content: [{ id: 5, description: 'Novo' }], page: 0, size: 25, totalElements: 1 };
    const before = new Date('2026-11-09T20:00:00Z');
    let notices: NoticeService;

    beforeEach(() => {
      jest.useFakeTimers();
      notices = TestBed.inject(NoticeService);
      cache.get.mockResolvedValue({ value: OLD, syncedAt: before });
    });
    afterEach(() => jest.useRealTimers());

    function write(method = 'PATCH', path = '/transactions/9'): void {
      http.request(method, `${API}${path}`, { body: {} }).subscribe({ error: () => undefined });
      backend.expectOne(`${API}${path}`).flush({});
    }
    function read(url = LIST) {
      const received = jest.fn();
      const failed = jest.fn();
      http.get(url).subscribe({ next: received, error: failed });
      return { received, failed, request: backend.expectOne(url) };
    }

    it.each([
      ['edição do lançamento', 'PATCH', '/transactions/9'],
      ['pagamento do lançamento', 'POST', '/transactions/9/pay'],
      ['mudança de valor (fora da fila)', 'POST', '/transaction-groups/3/amount-changes'],
      ['encerramento (fora da fila)', 'POST', '/transaction-groups/3/end'],
    ])('depois de %s, a lista lenta não recebe a cópia aos 3 s e recebe o dado novo quando chega', async (_name, method, path) => {
      write(method, path);
      const { received, request } = read();

      await jest.advanceTimersByTimeAsync(6_000);
      expect(received).not.toHaveBeenCalled();
      request.flush(NEW);

      expect(received).toHaveBeenCalledTimes(1);
      expect(received).toHaveBeenCalledWith(NEW);
    });

    it('escrita fora da fila cuja resposta se perdeu (status 0) também conta: o servidor pode ter aplicado', async () => {
      http.post(`${API}/transaction-groups/3/end`, {}).subscribe({ error: () => undefined });
      backend.expectOne(`${API}/transaction-groups/3/end`).error(new ProgressEvent('error'), { status: 0 });
      const { received, request } = read();

      await jest.advanceTimersByTimeAsync(6_000);
      expect(received).not.toHaveBeenCalled();
      request.flush(NEW);
    });

    it.each([502, 504])('escrita fora da fila com %s também conta: o servidor pode ter aplicado', async (status) => {
      http.post(`${API}/transaction-groups/3/end`, {}).subscribe({ error: () => undefined });
      backend.expectOne(`${API}/transaction-groups/3/end`).flush('', { status, statusText: 'Bad Gateway' });
      const { received, request } = read();

      await jest.advanceTimersByTimeAsync(6_000);
      expect(received).not.toHaveBeenCalled();
      request.flush(NEW);
    });

    it('escrita recusada pelo servidor não conta: a cópia segue respondendo aos 3 s', async () => {
      http.post(`${API}/transaction-groups/3/end`, {}).subscribe({ error: () => undefined });
      backend.expectOne(`${API}/transaction-groups/3/end`).flush({}, { status: 409, statusText: 'Conflict' });
      const { received, request } = read();

      await jest.advanceTimersByTimeAsync(3_001);

      expect(received).toHaveBeenCalledWith(OLD);
      request.flush(OLD);
    });

    it('depois de um pagamento de fatura, a fatura lenta também espera o servidor', async () => {
      write('POST', '/accounts/2/invoices/2026-11/payments');
      const { received, request } = read(INVOICE);

      await jest.advanceTimersByTimeAsync(6_000);
      expect(received).not.toHaveBeenCalled();
      request.flush({ remaining: '0.00' });

      expect(received).toHaveBeenCalledWith({ remaining: '0.00' });
    });

    it('passado o teto de espera, a cópia responde e o pedido segue vivo em segundo plano', async () => {
      write();
      const { received, request } = read();

      await jest.advanceTimersByTimeAsync(FRESH_READ_MAX_WAIT_MS - 1);
      expect(received).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(2);

      expect(received).toHaveBeenCalledWith(OLD);
      expect(state.staleSince()).toEqual(before);
      expect(request.cancelled).toBe(false);
      request.flush(NEW);
      await jest.advanceTimersByTimeAsync(0);
      expect(notices.dataChangedCount()).toBe(1);
    });

    it('no teto de espera a cópia é relida: se o usuário mudou no caminho, nada é entregue', async () => {
      write();
      const { received, request } = read();
      await jest.advanceTimersByTimeAsync(3_001);
      userId = 'user-2';

      await jest.advanceTimersByTimeAsync(FRESH_READ_MAX_WAIT_MS);

      expect(received).not.toHaveBeenCalled();
      request.flush(NEW);
    });

    it('falha de rede no meio da espera entrega a cópia na hora', async () => {
      write();
      const { received, request } = read();
      await jest.advanceTimersByTimeAsync(10_000);

      request.error(new ProgressEvent('error'), { status: 0 });
      await jest.advanceTimersByTimeAsync(0);

      expect(received).toHaveBeenCalledWith(OLD);
    });

    it('503 de manutenção no meio da espera entrega a cópia na hora', async () => {
      write();
      const { received, request } = read();
      await jest.advanceTimersByTimeAsync(10_000);

      request.flush({ code: ADMIN_ERROR_CODES.maintenance }, { status: 503, statusText: 'Unavailable' });
      await jest.advanceTimersByTimeAsync(0);

      expect(received).toHaveBeenCalledWith(OLD);
    });

    it('com o aparelho sem conexão, a cópia responde na hora, com a pendência por cima', async () => {
      write();
      online.set(false);
      ops.set([
        { id: 'e', kind: 'EDIT_TX', method: 'PATCH', path: '/transactions/5', body: { description: 'Na fila', version: 0 }, createdAt: 1, state: 'PENDING', label: 'Editar', entity: { type: 'TRANSACTION', id: 5 }, schema: 2 },
      ]);
      const received = jest.fn();

      http.get(LIST).subscribe(received);
      await jest.advanceTimersByTimeAsync(0);

      expect(received.mock.calls[0][0].content[0]).toMatchObject({ description: 'Na fila', pendingChange: true });
    });

    it('operação só enfileirada não conta como escrita no servidor: a cópia responde aos 3 s', async () => {
      online.set(false);
      http.patch(`${API}/transactions/9`, { version: 0 }).subscribe();
      await jest.advanceTimersByTimeAsync(0);
      online.set(true);
      ops.set([]);
      const { received, request } = read();

      await jest.advanceTimersByTimeAsync(3_001);

      expect(received).toHaveBeenCalled();
      request.flush(OLD);
    });

    it('as demais leituras continuam com 3 s depois de uma escrita', async () => {
      write();
      const { received, request } = read(`${API}/dashboard?month=2026-11`);

      await jest.advanceTimersByTimeAsync(3_001);

      expect(received).toHaveBeenCalledWith(OLD);
      request.flush(OLD);
    });

    it('cópia guardada depois da escrita responde aos 3 s', async () => {
      write();
      cache.get.mockResolvedValue({ value: NEW, syncedAt: new Date(Date.now() + 1) });
      const { received, request } = read();

      await jest.advanceTimersByTimeAsync(3_001);

      expect(received).toHaveBeenCalledWith(NEW);
      request.flush(NEW);
    });

    it('leitura em primeiro plano que cruzou uma escrita é entregue a quem pediu, mas não vai para a cópia', async () => {
      const { received, request } = read();
      write();

      request.flush(OLD);

      expect(received).toHaveBeenCalledWith(OLD);
      expect(cache.put).not.toHaveBeenCalled();
    });

    describe('leitura em segundo plano anterior à ação', () => {
      async function scenario() {
        const first = read();
        await jest.advanceTimersByTimeAsync(3_001);
        write();
        const second = read();
        await jest.advanceTimersByTimeAsync(3_001);
        return { first, second };
      }

      it('não cancela o pedido novo; chegando antes dele, não grava nem avisa, e a leitura é refeita', async () => {
        const { first, second } = await scenario();
        expect(second.request.cancelled).toBe(false);

        first.request.flush({ ...OLD, totalElements: 9 });
        await jest.advanceTimersByTimeAsync(0);
        expect(cache.put).not.toHaveBeenCalled();
        expect(notices.dataChangedCount()).toBe(0);

        const [again] = backend.match(LIST);
        again.flush(NEW);
        second.request.flush(NEW);
        expect(second.received).toHaveBeenCalledWith(NEW);
      });

      it('chegando depois do pedido novo, não grava por cima dele', async () => {
        const { first, second } = await scenario();
        second.request.flush(NEW);
        cache.put.mockClear();

        first.request.flush({ ...OLD, totalElements: 9 });
        await jest.advanceTimersByTimeAsync(0);
        expect(cache.put).not.toHaveBeenCalled();
        expect(notices.dataChangedCount()).toBe(0);

        backend.expectOne(LIST).flush(NEW);
      });
    });

    it('escrita sem relação com a tela (sem releitura dela): a leitura descartada é refeita, atualiza a cópia e avisa as telas', async () => {
      const { request } = read(`${API}/dashboard?month=2026-11`);
      await jest.advanceTimersByTimeAsync(3_001);
      write('PUT', '/categories/2');

      request.flush(OLD);
      await jest.advanceTimersByTimeAsync(0);
      expect(cache.put).not.toHaveBeenCalled();
      backend.expectOne(`${API}/dashboard?month=2026-11`).flush(NEW);
      await jest.advanceTimersByTimeAsync(0);

      expect(cache.put).toHaveBeenCalledWith(`${API}/dashboard?month=2026-11`, NEW);
      expect(state.staleSince()).toBeNull();
      expect(notices.dataChangedCount()).toBe(1);
    });

    it('leitura descartada não é refeita quando o usuário mudou', async () => {
      const { request } = read();
      await jest.advanceTimersByTimeAsync(3_001);
      write();
      userId = 'user-2';

      request.flush(NEW);
      await jest.advanceTimersByTimeAsync(0);

      backend.expectNone(LIST);
      expect(cache.put).not.toHaveBeenCalled();
    });
  });

  describe('lista de lançamentos com operações pendentes', () => {
    const op: PendingOp = {
      id: 'op-1', kind: 'CREATE_GROUP', method: 'POST', schema: 2, path: '/transaction-groups', createdAt: 1, state: 'PENDING', label: 'Mercado',
      body: { description: 'Mercado', recurrenceType: 'VARIABLE', totalAmount: '10.00', accountId: 1, categoryId: 10, purchaseDate: '2026-11-08', firstDueDate: '2026-11-12' },
    };

    it('mostra o lançamento novo na lista mesmo vinda do servidor', async () => {
      ops.set([op]);
      const result = new Promise<{ content: { description: string; id: number }[]; totalElements: number }>((resolve) =>
        http.get<never>(`${API}/transactions?month=2026-11&page=0&size=25`).subscribe(resolve as never),
      );
      backend.expectOne(`${API}/transactions?month=2026-11&page=0&size=25`).flush({ content: [], page: 0, size: 25, totalElements: 0 });

      const page = await result;
      expect(page.totalElements).toBe(1);
      expect(page.content[0]).toMatchObject({ description: 'Mercado' });
      expect(page.content[0].id).toBeLessThan(0);
      // a cópia local guarda a resposta original, sem os itens locais
      expect(cache.put).toHaveBeenCalledWith(expect.any(String), { content: [], page: 0, size: 25, totalElements: 0 });
    });

    it('também mostra na lista vinda da cópia local quando está sem conexão', async () => {
      ops.set([op]);
      online.set(false);
      cache.get.mockResolvedValue({ value: { content: [], page: 0, size: 25, totalElements: 0 }, syncedAt: new Date() });
      const result = new Promise<{ totalElements: number }>((resolve) => http.get<never>(`${API}/transactions?month=2026-11`).subscribe(resolve as never));

      backend.expectNone(`${API}/transactions?month=2026-11`);

      expect((await result).totalElements).toBe(1);
    });

    it('o período da consulta (dateFrom e dateTo) filtra o lançamento novo, sem o mês', async () => {
      ops.set([op]);
      online.set(false);
      cache.get.mockResolvedValue({ value: { content: [], page: 0, size: 25, totalElements: 0 }, syncedAt: new Date() });
      const within = new Promise<{ totalElements: number }>((resolve) => http.get<never>(`${API}/transactions?dateFrom=2026-11-12&dateTo=2026-11-12`).subscribe(resolve as never));
      expect((await within).totalElements).toBe(1);

      const outside = new Promise<{ totalElements: number }>((resolve) => http.get<never>(`${API}/transactions?dateFrom=2026-11-13`).subscribe(resolve as never));
      expect((await outside).totalElements).toBe(0);
    });

    it('o titular da consulta filtra o lançamento novo (conta sem o campo vale pessoa física)', async () => {
      ops.set([op]);
      online.set(false);
      cache.get.mockResolvedValue({ value: { content: [], page: 0, size: 25, totalElements: 0 }, syncedAt: new Date() });
      const total = async (holderType: string) =>
        (await new Promise<{ totalElements: number }>((resolve) => http.get<never>(`${API}/transactions?month=2026-11&holderType=${holderType}`).subscribe(resolve as never)))
          .totalElements;

      expect(await total('PF')).toBe(1);
      expect(await total('PJ')).toBe(0);
    });

    it('lançamento com payNow criado sem conexão aparece como pago', async () => {
      const today = todayIso();
      ops.set([{ ...op, body: { ...(op.body as object), firstDueDate: today, purchaseDate: today, payNow: true } }]);
      online.set(false);
      cache.get.mockResolvedValue({ value: { content: [], page: 0, size: 25, totalElements: 0 }, syncedAt: new Date() });

      const page = await new Promise<{ content: { status: string; paymentDate?: string; overdue: boolean }[] }>((resolve) =>
        http.get<never>(`${API}/transactions?dateFrom=${today}&dateTo=${today}`).subscribe(resolve as never),
      );

      expect(page.content[0]).toMatchObject({ status: 'PAID', paymentDate: today, overdue: false });
    });

    it('filtra lançamentos locais pelo termo de busca q (case-insensitive)', async () => {
      ops.set([op]);
      online.set(false);
      cache.get.mockResolvedValue({ value: { content: [], page: 0, size: 25, totalElements: 0 }, syncedAt: new Date() });

      const hit = await new Promise<{ totalElements: number }>((resolve) =>
        http.get<never>(`${API}/transactions?month=2026-11&q=MERC`).subscribe(resolve as never),
      );
      expect(hit.totalElements).toBe(1);

      const miss = await new Promise<{ totalElements: number }>((resolve) =>
        http.get<never>(`${API}/transactions?month=2026-11&q=farmacia`).subscribe(resolve as never),
      );
      expect(miss.totalElements).toBe(0);
    });

    it('filtra lançamentos locais por tagIds e enfileira PATCH com notes sem expor o texto no rótulo', async () => {
      online.set(false);
      await new Promise((resolve) =>
        http.patch(`${API}/transactions/5`, { notes: 'Segredo confidencial', tagIds: [7], version: 1 }).subscribe(resolve),
      );
      expect(queue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'EDIT_TX',
          label: 'Editar lançamento 5 (observação, tags)',
        }),
      );
      expect((queue.enqueue.mock.calls[0][0] as { label: string }).label).not.toContain('Segredo');

      ops.set([{ ...op, body: { ...(op.body as object), tagIds: [7] } }]);
      cache.get.mockResolvedValue({ value: { content: [], page: 0, size: 25, totalElements: 0 }, syncedAt: new Date() });
      const hit = await new Promise<{ totalElements: number }>((resolve) =>
        http.get<never>(`${API}/transactions?month=2026-11&tagIds=7`).subscribe(resolve as never),
      );
      expect(hit.totalElements).toBe(1);
      const miss = await new Promise<{ totalElements: number }>((resolve) =>
        http.get<never>(`${API}/transactions?month=2026-11&tagIds=99`).subscribe(resolve as never),
      );
      expect(miss.totalElements).toBe(0);
    });
  });
});
