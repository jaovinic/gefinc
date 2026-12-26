import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL, CLIENT_KIND, LOGIN_REDIRECT, ReferenceData, SESSION_ENDED, SessionService, StoredTokens, TokenStore } from '@gefinc/ui-shared';
import { MOBILE_INTERCEPTORS } from '../http-interceptors';
import { CacheStore } from './cache-store';
import { NetworkStatus } from './network-status';
import { BYPASS_OFFLINE } from './offline-context';
import { PendingOp, PendingQueue } from './pending-queue';
import { UserScope } from './user-scope';

const API = 'http://api.test/api/v1';
const REFRESH = `${API}/auth/refresh`;
const PAY = `${API}/transactions/9/pay`;
const COPY = { value: [{ id: 1 }], syncedAt: new Date('2026-11-09T20:00:00Z') };

class FakeStore extends TokenStore {
  access: string | null = 'acesso-1';
  refresh: string | null = 'refresh-1';
  accessToken() {
    return this.access;
  }
  refreshToken() {
    return this.refresh;
  }
  save(tokens: StoredTokens) {
    this.access = tokens.accessToken;
    this.refresh = tokens.refreshToken ?? this.refresh;
  }
  clear() {
    this.access = null;
    this.refresh = null;
  }
}

/** Renovação da sessão com o offline do mobile, na mesma ordem de interceptors do app. */
describe('renovação da sessão no mobile', () => {
  const cache = {
    put: jest.fn(async () => undefined),
    get: jest.fn(async (): Promise<{ value: unknown; syncedAt: Date } | null> => null),
  };
  const queue = {
    ops: signal<PendingOp[]>([]),
    enqueue: jest.fn(async (input: Partial<PendingOp>) => input as PendingOp),
    hasLive: jest.fn(() => false),
  };
  const sessionEnded = jest.fn();
  const redirect = jest.fn();
  let store: FakeStore;
  let http: HttpClient;
  let backend: HttpTestingController;
  let session: SessionService;

  beforeEach(() => {
    cache.put.mockClear();
    cache.get.mockReset().mockResolvedValue(null);
    queue.enqueue.mockClear();
    sessionEnded.mockClear();
    redirect.mockClear();
    store = new FakeStore();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors(MOBILE_INTERCEPTORS)),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: API },
        { provide: CLIENT_KIND, useValue: 'mobile' },
        { provide: TokenStore, useValue: store },
        { provide: SESSION_ENDED, useValue: sessionEnded },
        { provide: LOGIN_REDIRECT, useValue: redirect },
        { provide: CacheStore, useValue: cache },
        { provide: PendingQueue, useValue: queue },
        { provide: NetworkStatus, useValue: { online: signal(true) } },
        {
          provide: ReferenceData,
          useValue: { accounts: signal([]), categories: signal([]), tags: signal([]), reset: jest.fn() },
        },
        { provide: UserScope, useValue: { id: () => 'user-1' } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    session = TestBed.inject(SessionService);
    session.authenticated.set(true);
  });
  afterEach(() => {
    jest.useRealTimers();
    backend.verify();
  });

  /** Espera, com teto de tentativas, um pedido que depende de uma etapa assíncrona. */
  async function requestTo(url: string): Promise<TestRequest> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const [found] = backend.match(url);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error(`Nenhum pedido para ${url}`);
  }

  function outcome<T>(request: { subscribe: (observer: { next: (v: T) => void; error: (e: unknown) => void }) => unknown }) {
    return new Promise<{ value?: T; error?: unknown }>((resolve) =>
      request.subscribe({ next: (value) => resolve({ value }), error: (error) => resolve({ error }) }),
    );
  }

  const unauthorized = (request: TestRequest) => request.flush({}, { status: 401, statusText: 'Unauthorized' });
  const noNetwork = (request: TestRequest) => request.error(new ProgressEvent('error'), { status: 0 });
  const renew = (request: TestRequest) => request.flush({ accessToken: 'acesso-2', refreshToken: 'refresh-2', expiresIn: 900 });
  const sessionKept = () => {
    expect(sessionEnded).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    expect(session.authenticated()).toBe(true);
    expect(store.refresh).toBe('refresh-1');
  };

  it('GET com 401 e renovação sem rede entrega a cópia e mantém a sessão', async () => {
    cache.get.mockResolvedValue(COPY);
    const result = outcome(http.get(`${API}/accounts`));

    unauthorized(backend.expectOne(`${API}/accounts`));
    noNetwork(backend.expectOne(REFRESH));

    expect(await result).toEqual({ value: COPY.value });
    sessionKept();
  });

  it('GET sem cópia e renovação sem rede devolve OFFLINE_NO_DATA', async () => {
    const result = outcome(http.get(`${API}/accounts`));

    unauthorized(backend.expectOne(`${API}/accounts`));
    noNetwork(backend.expectOne(REFRESH));

    expect(await result).toMatchObject({ error: { status: 0, error: { code: 'OFFLINE_NO_DATA' } } });
    sessionKept();
  });

  it('a requisição seguinte tenta renovar de novo e traz o dado novo', async () => {
    cache.get.mockResolvedValue(COPY);
    const first = outcome(http.get(`${API}/accounts`));
    unauthorized(backend.expectOne(`${API}/accounts`));
    noNetwork(backend.expectOne(REFRESH));
    await first;

    const second = outcome(http.get(`${API}/accounts`));
    unauthorized(backend.expectOne(`${API}/accounts`));
    renew(backend.expectOne(REFRESH));
    backend.expectOne(`${API}/accounts`).flush([{ id: 2 }]);

    expect(await second).toEqual({ value: [{ id: 2 }] });
  });

  it.each([
    ['sem rede', (request: TestRequest) => noNetwork(request)],
    [
      'em manutenção',
      (request: TestRequest) => request.flush({ code: 'MAINTENANCE' }, { status: 503, statusText: 'Service Unavailable' }),
    ],
  ])('escrita com 401 e renovação %s vai para a fila com a mesma chave do envio', async (_, fail) => {
    const result = outcome(http.post(PAY, { paymentDate: '2026-11-10' }, { observe: 'response' }));

    const sent = backend.expectOne(PAY);
    const key = sent.request.headers.get('Idempotency-Key');
    unauthorized(sent);
    fail(backend.expectOne(REFRESH));

    expect(await result).toMatchObject({ value: { status: 202 } });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(queue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ id: key, kind: 'PAY' }));
    sessionKept();
  });

  it('renovação OK: a repetição leva a mesma Idempotency-Key', async () => {
    const result = outcome(http.post(PAY, { paymentDate: '2026-11-10' }));

    const sent = backend.expectOne(PAY);
    const key = sent.request.headers.get('Idempotency-Key');
    unauthorized(sent);
    renew(backend.expectOne(REFRESH));
    const retry = backend.expectOne(PAY);

    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    expect(retry.request.headers.get('Authorization')).toBe('Bearer acesso-2');
    retry.flush({});
    await result;
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('renovação com 500 em escrita: mostra o erro e não enfileira', async () => {
    const result = outcome(http.post(PAY, { paymentDate: '2026-11-10' }));

    unauthorized(backend.expectOne(PAY));
    backend.expectOne(REFRESH).flush({}, { status: 500, statusText: 'Erro' });

    expect(await result).toMatchObject({ error: { status: 500 } });
    expect(queue.enqueue).not.toHaveBeenCalled();
    sessionKept();
  });

  it('renovação recusada: encerra a sessão e não enfileira', async () => {
    const result = outcome(http.post(PAY, { paymentDate: '2026-11-10' }));

    unauthorized(backend.expectOne(PAY));
    unauthorized(backend.expectOne(REFRESH));

    expect(await result).toMatchObject({ error: { status: 401 } });
    expect(sessionEnded).toHaveBeenCalledWith('expired');
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('renovação travada: a cópia responde em 3 s', async () => {
    jest.useFakeTimers();
    cache.get.mockResolvedValue(COPY);
    let value: unknown;
    http.get(`${API}/accounts`).subscribe((v) => (value = v));

    unauthorized(backend.expectOne(`${API}/accounts`));
    const refresh = backend.expectOne(REFRESH);
    await jest.advanceTimersByTimeAsync(3_000);

    expect(value).toEqual(COPY.value);
    // A renovação segue viva e a leitura em segundo plano se completa.
    renew(refresh);
    backend.expectOne(`${API}/accounts`).flush(COPY.value);
  });

  it('pedido da fila (BYPASS_OFFLINE) com renovação sem rede recebe status 0', async () => {
    cache.get.mockResolvedValue(COPY);
    const result = outcome(http.post(PAY, {}, { context: new HttpContext().set(BYPASS_OFFLINE, true) }));

    unauthorized(await requestTo(PAY));
    noNetwork(backend.expectOne(REFRESH));

    expect(await result).toMatchObject({ error: { status: 0 } });
    expect(queue.enqueue).not.toHaveBeenCalled();
    sessionKept();
  });
});
