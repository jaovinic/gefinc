import { TestBed } from '@angular/core/testing';
import { clearExportCache } from '../files/export-cache';
import { CACHE_KEY_STORAGE, CacheCrypto } from './cache-crypto';
import { CacheStore } from './cache-store';
import { DevicePreferences } from '../lock/device-preferences';
import { RemindersService } from '../reminders/reminders.service';
import { LocalDataWipe } from './local-data-wipe';
import { PendingQueue } from './pending-queue';
import { UserScope } from './user-scope';

jest.mock('../files/export-cache', () => ({ clearExportCache: jest.fn(async () => undefined) }));

describe('LocalDataWipe (dados locais ao encerrar a sessão)', () => {
  const cache = { clearUser: jest.fn(async () => undefined), clearAll: jest.fn(async () => undefined) };
  const crypto = { reset: jest.fn(async () => undefined) };
  const queue = { discardAll: jest.fn(async () => undefined) };
  const prefs = { clear: jest.fn(async () => undefined) };
  const reminders = { cancelAll: jest.fn(async () => undefined) };
  const removed: string[] = [];

  beforeEach(() => {
    for (const fn of [cache.clearUser, cache.clearAll, crypto.reset, queue.discardAll, prefs.clear, reminders.cancelAll]) fn.mockClear();
    removed.length = 0;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: CacheStore, useValue: cache },
        { provide: CacheCrypto, useValue: crypto },
        { provide: PendingQueue, useValue: queue },
        { provide: DevicePreferences, useValue: prefs },
        { provide: RemindersService, useValue: reminders },
        { provide: UserScope, useValue: { id: () => '7' } },
        { provide: CACHE_KEY_STORAGE, useValue: {} },
      ],
    });
  });

  it('sair apaga a cópia local, a fila e a chave de cifra', async () => {
    localStorage.setItem('gefinc.mobile.notified-alerts', '[1,2]');
    await TestBed.inject(LocalDataWipe).onSessionEnded('logout');

    expect(cache.clearAll).toHaveBeenCalled();
    expect(queue.discardAll).toHaveBeenCalled();
    expect(crypto.reset).toHaveBeenCalled();
    expect(prefs.clear).toHaveBeenCalledWith('7');
    expect(reminders.cancelAll).toHaveBeenCalled();
    expect(localStorage.getItem('gefinc.mobile.notified-alerts')).toBeNull();
  });

  it('exclusão da conta apaga tudo, como sair', async () => {
    await TestBed.inject(LocalDataWipe).onSessionEnded('deleted');

    expect(queue.discardAll).toHaveBeenCalled();
    expect(crypto.reset).toHaveBeenCalled();
  });

  it('sessão expirada apaga só a cópia local: a fila e a chave ficam para o mesmo usuário continuar depois', async () => {
    await TestBed.inject(LocalDataWipe).onSessionEnded('expired');

    expect(cache.clearUser).toHaveBeenCalledWith('7');
    expect(queue.discardAll).not.toHaveBeenCalled();
    expect(crypto.reset).not.toHaveBeenCalled();
    expect(reminders.cancelAll).not.toHaveBeenCalled();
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
