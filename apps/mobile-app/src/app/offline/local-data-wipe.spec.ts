import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '@gefinc/ui-shared';
import { clearExportCache } from '../files/export-cache';
import { CACHE_KEY_STORAGE, CacheCrypto } from './cache-crypto';
import { CacheStore } from './cache-store';
import { DevicePreferences } from '../lock/device-preferences';
import { RemindersService } from '../reminders/reminders.service';
import { LocalDataWipe } from './local-data-wipe';
import { NetworkStatus } from './network-status';
import { PendingQueue } from './pending-queue';
import { SyncEngine } from './sync-engine';
import { UserScope } from './user-scope';

const stored = new Map<string, string>();

jest.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: jest.fn(async ({ key }: { key: string }) => ({ value: stored.get(key) ?? null })),
    set: jest.fn(async ({ key, value }: { key: string; value: string }) => void stored.set(key, value)),
    remove: jest.fn(async ({ key }: { key: string }) => void stored.delete(key)),
    keys: jest.fn(async () => ({ keys: [...stored.keys()] })),
  },
}));

jest.mock('../files/export-cache', () => ({ clearExportCache: jest.fn(async () => undefined) }));

describe('LocalDataWipe (dados locais ao encerrar a sessão)', () => {
  const cache = { clearUser: jest.fn(async () => undefined), clearAll: jest.fn(async () => undefined) };
  const crypto = { reset: jest.fn(async () => undefined) };
  const queue = { discardAll: jest.fn(async () => undefined), hasStored: jest.fn(async () => false) };
  const prefs = { clear: jest.fn(async () => undefined) };
  const reminders = { cancelAll: jest.fn(async () => undefined) };
  const removed: string[] = [];
  let userId: string | null;

  beforeEach(() => {
    for (const fn of [cache.clearUser, cache.clearAll, crypto.reset, queue.discardAll, prefs.clear, reminders.cancelAll]) fn.mockClear();
    removed.length = 0;
    userId = '7';
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: CacheStore, useValue: cache },
        { provide: CacheCrypto, useValue: crypto },
        { provide: PendingQueue, useValue: queue },
        { provide: DevicePreferences, useValue: prefs },
        { provide: RemindersService, useValue: reminders },
        { provide: UserScope, useValue: { id: () => userId } },
        { provide: CACHE_KEY_STORAGE, useValue: {} },
      ],
    });
  });

  it('sair apaga a cópia local, a fila e a chave de cifra', async () => {
    localStorage.setItem('gefinc.mobile.notified-alerts', '[1,2]');
    await TestBed.inject(LocalDataWipe).onSessionEnded('logout');

    expect(cache.clearAll).toHaveBeenCalled();
    expect(queue.discardAll).toHaveBeenCalledWith('7');
    expect(crypto.reset).toHaveBeenCalled();
    expect(prefs.clear).toHaveBeenCalledWith('7');
    expect(reminders.cancelAll).toHaveBeenCalled();
    expect(localStorage.getItem('gefinc.mobile.notified-alerts')).toBeNull();
  });

  it('exclusão da conta apaga tudo, como sair', async () => {
    await TestBed.inject(LocalDataWipe).onSessionEnded('deleted');

    expect(queue.discardAll).toHaveBeenCalledWith('7');
    expect(crypto.reset).toHaveBeenCalled();
  });

  it('sessão expirada apaga só a cópia local: a fila e a chave ficam para o mesmo usuário continuar depois', async () => {
    await TestBed.inject(LocalDataWipe).onSessionEnded('expired');

    expect(cache.clearUser).toHaveBeenCalledWith('7');
    expect(queue.discardAll).not.toHaveBeenCalled();
    expect(crypto.reset).not.toHaveBeenCalled();
    expect(reminders.cancelAll).not.toHaveBeenCalled();
  });

  it.each(['expired', 'logout'] as const)('%s: identifica o usuário antes de a sessão apagar os tokens', async (reason) => {
    const done = TestBed.inject(LocalDataWipe).onSessionEnded(reason);
    // O `SessionService` apaga os tokens logo depois de chamar a limpeza, sem esperar por ela.
    userId = null;
    await done;

    if (reason === 'expired') {
      expect(cache.clearUser).toHaveBeenCalledWith('7');
    } else {
      expect(prefs.clear).toHaveBeenCalledWith('7');
    }
  });

  it('qualquer fim de sessão apaga os arquivos exportados que ficaram no cache', async () => {
    const wipe = TestBed.inject(LocalDataWipe);
    const clear = clearExportCache as jest.Mock;
    for (const reason of ['logout', 'deleted', 'expired'] as const) {
      clear.mockClear();
      await wipe.onSessionEnded(reason);
      expect(clear).toHaveBeenCalledTimes(1);
    }
  });

  it('falha ao apagar os arquivos exportados não interrompe o restante da limpeza', async () => {
    (clearExportCache as jest.Mock).mockRejectedValueOnce(new Error('plugin indisponível'));

    await TestBed.inject(LocalDataWipe).onSessionEnded('logout');

    expect(crypto.reset).toHaveBeenCalled();
  });
});

describe('LocalDataWipe com a fila real', () => {
  let userId: string | null;
  let key: string | null;
  const noop = async () => undefined;

  beforeEach(() => {
    stored.clear();
    userId = '7';
    key = null;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: CacheStore, useValue: { clearUser: noop, clearAll: noop } },
        { provide: DevicePreferences, useValue: { clear: noop } },
        { provide: RemindersService, useValue: { cancelAll: noop } },
        { provide: UserScope, useValue: { id: () => userId } },
        {
          provide: CACHE_KEY_STORAGE,
          useValue: {
            read: async () => key,
            write: async (value: string) => void (key = value),
            remove: async () => void (key = null),
          },
        },
      ],
    });
  });

  async function endSession(reason: 'logout' | 'deleted' | 'expired') {
    await TestBed.inject(PendingQueue).enqueue({ kind: 'CREATE_GROUP', path: '/transaction-groups', body: {}, label: 'A' });
    expect(stored.has('gefinc.pending-ops.7')).toBe(true);
    const done = TestBed.inject(LocalDataWipe).onSessionEnded(reason);
    // Os tokens, de onde vem o usuário, são apagados logo depois da chamada.
    userId = null;
    await done;
  }

  it.each(['logout', 'deleted'] as const)('%s: remove a fila cifrada e a chave, mesmo já sem token', async (reason) => {
    await endSession(reason);

    expect(stored.has('gefinc.pending-ops.7')).toBe(false);
    expect(key).toBeNull();
  });

  it('expired: preserva a fila cifrada e a chave', async () => {
    await endSession('expired');

    expect(stored.has('gefinc.pending-ops.7')).toBe(true);
    expect(key).not.toBeNull();
  });
});

describe('LocalDataWipe com filas de dois usuários no mesmo aparelho', () => {
  const API = 'http://api.test/api/v1';
  const ANA = '7';
  const BIA = '8';
  const ANA_QUEUE = `gefinc.pending-ops.${ANA}`;
  const BIA_QUEUE = `gefinc.pending-ops.${BIA}`;
  const ANA_OP = '11111111-1111-4111-8111-111111111111';
  const noop = async () => undefined;
  let userId: string | null;
  let key: string | null;

  /** App reaberto: instâncias novas (sem a `CryptoKey` em memória) sobre o mesmo armazenamento. */
  function reopen() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: API },
        { provide: NetworkStatus, useValue: { online: signal(true) } },
        { provide: CacheStore, useValue: { clearUser: noop, clearAll: noop } },
        { provide: DevicePreferences, useValue: { clear: noop } },
        { provide: RemindersService, useValue: { cancelAll: noop } },
        { provide: UserScope, useValue: { id: () => userId } },
        {
          provide: CACHE_KEY_STORAGE,
          useValue: {
            read: async () => key,
            write: async (value: string) => void (key = value),
            remove: async () => void (key = null),
          },
        },
      ],
    });
  }

  beforeEach(() => {
    stored.clear();
    userId = ANA;
    key = null;
    reopen();
  });

  const queue = () => TestBed.inject(PendingQueue);
  const add = (label: string, id?: string) =>
    queue().enqueue({ kind: 'CREATE_GROUP', path: '/transaction-groups', body: { description: label }, label, id });
  const encrypt = (value: unknown) => TestBed.inject(CacheCrypto).encrypt(JSON.stringify(value));

  async function endSession(reason: 'logout' | 'deleted' | 'expired') {
    const done = TestBed.inject(LocalDataWipe).onSessionEnded(reason);
    const ended = userId;
    userId = null;
    await done;
    return ended;
  }

  async function signInAs(user: string) {
    userId = user;
    await queue().load();
  }

  /** A de Ana fica pendente e a sessão dela expira; Bia entra no mesmo aparelho. */
  async function anaExpiresAndBiaSignsIn() {
    await add('da Ana', ANA_OP);
    await endSession('expired');
    await signInAs(BIA);
  }

  async function nextRequest(http: HttpTestingController): Promise<TestRequest> {
    for (let i = 0; i < 100; i++) {
      const [request] = http.match(`${API}/transaction-groups`);
      if (request) return request;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('nenhuma requisição enviada');
  }

  it.each(['logout', 'deleted'] as const)('Bia com operação pendente (%s): a fila dela sai e a de Ana continua legível', async (reason) => {
    await anaExpiresAndBiaSignsIn();
    await add('da Bia');

    await endSession(reason);

    expect(stored.has(BIA_QUEUE)).toBe(false);
    expect(key).not.toBeNull();
    reopen();
    await signInAs(ANA);
    expect(queue().ops().map((o) => o.label)).toEqual(['da Ana']);
  });

  it('Bia sem fila sai: a chave fica para a fila de Ana', async () => {
    await anaExpiresAndBiaSignsIn();

    await endSession('logout');

    expect(key).not.toBeNull();
    reopen();
    await signInAs(ANA);
    expect(queue().ops()).toHaveLength(1);
  });

  it('Ana volta e envia a operação uma vez, com a chave de idempotência original', async () => {
    await anaExpiresAndBiaSignsIn();
    await add('da Bia');
    await endSession('logout');
    reopen();
    await signInAs(ANA);
    const http = TestBed.inject(HttpTestingController);

    const done = TestBed.inject(SyncEngine).flush();
    const request = await nextRequest(http);
    expect(request.request.headers.get('Idempotency-Key')).toBe(ANA_OP);
    expect(request.request.body).toEqual({ description: 'da Ana' });
    request.flush({});
    await done;

    http.verify();
    expect(queue().ops()).toEqual([]);
    expect(stored.has(ANA_QUEUE)).toBe(false);
  });

  it('Bia não vê nem envia a operação de Ana', async () => {
    await anaExpiresAndBiaSignsIn();
    await endSession('logout');
    reopen();

    await signInAs(BIA);
    await TestBed.inject(SyncEngine).flush();

    expect(queue().ops()).toEqual([]);
    TestBed.inject(HttpTestingController).expectNone(() => true);
  });

  it.each([
    ['corrompida', async () => 'lixo'],
    ['vazia', () => encrypt([])],
    [
      'cifrada com uma chave que já não existe',
      async () => {
        const old = await encrypt([{ id: 'a' }]);
        key = null;
        reopen();
        return old;
      },
    ],
  ])('outra fila %s não prende a chave nem é apagada', async (_name, make) => {
    const value = await make();
    stored.set(ANA_QUEUE, value);
    userId = BIA;
    await add('da Bia');

    await endSession('logout');

    expect(key).toBeNull();
    expect(stored.get(ANA_QUEUE)).toBe(value);
  });

  it('outra fila só com recusadas mantém a chave (os dados digitados são preservados)', async () => {
    const op = await add('da Ana');
    await queue().reject(op.id, 'A conta está inativa.');
    await endSession('expired');
    await signInAs(BIA);

    await endSession('logout');

    expect(key).not.toBeNull();
  });

  it('fim de sessão sem usuário identificado mantém a chave se houver fila', async () => {
    await add('da Ana');
    userId = null;

    await TestBed.inject(LocalDataWipe).onSessionEnded('logout');

    expect(stored.has(ANA_QUEUE)).toBe(true);
    expect(key).not.toBeNull();
  });

  it('quando o último usuário com fila sai, a chave é apagada', async () => {
    await anaExpiresAndBiaSignsIn();
    await endSession('logout');
    await signInAs(ANA);

    await endSession('logout');

    expect(stored.has(ANA_QUEUE)).toBe(false);
    expect(key).toBeNull();
  });
});
