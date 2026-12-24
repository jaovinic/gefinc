import { TestBed } from '@angular/core/testing';
import { SwUpdate, UnrecoverableStateEvent, VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { AppUpdateService, PAGE_RELOAD } from './app-update.service';

describe('AppUpdateService', () => {
  const versionUpdates = new Subject<VersionEvent>();
  const unrecoverable = new Subject<UnrecoverableStateEvent>();
  const activateUpdate = jest.fn(async () => true);
  const checkForUpdate = jest.fn(async () => false);
  const reload = jest.fn();
  let visibility: DocumentVisibilityState = 'visible';

  const version = (hash: string) => ({ hash });
  const ready: VersionEvent = { type: 'VERSION_READY', currentVersion: version('a'), latestVersion: version('b') };

  function create(isEnabled = true) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SwUpdate, useValue: { isEnabled, versionUpdates, unrecoverable, activateUpdate, checkForUpdate } },
        { provide: PAGE_RELOAD, useValue: reload },
      ],
    });
    return TestBed.inject(AppUpdateService);
  }

  const becomeVisible = () => document.dispatchEvent(new Event('visibilitychange'));

  beforeAll(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility }));

  beforeEach(() => {
    visibility = 'visible';
    sessionStorage.clear();
    activateUpdate.mockClear();
    checkForUpdate.mockClear();
    reload.mockClear();
  });

  it('avisa só quando a versão nova está pronta', () => {
    const service = create();
    expect(service.available()).toBe(false);

    versionUpdates.next({ type: 'VERSION_DETECTED', version: version('b') });
    expect(service.available()).toBe(false);

    versionUpdates.next(ready);
    expect(service.available()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it('atualizar ativa a versão nova e só então recarrega', async () => {
    const service = create();

    await service.apply();

    expect(activateUpdate).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(activateUpdate.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0]);
  });

  it('recarrega mesmo se a ativação falhar', async () => {
    activateUpdate.mockRejectedValueOnce(new Error('falhou'));
    const service = create();

    await service.apply();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('procura versão nova quando a página volta a ficar visível', () => {
    create();

    visibility = 'hidden';
    becomeVisible();
    expect(checkForUpdate).not.toHaveBeenCalled();

    visibility = 'visible';
    becomeVisible();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('procurar sem conexão falha em silêncio', async () => {
    checkForUpdate.mockRejectedValueOnce(new Error('sem rede'));
    const service = create();

    becomeVisible();
    await Promise.resolve();

    expect(service.available()).toBe(false);
  });

  it('versão irrecuperável recarrega uma única vez por aba', () => {
    create();

    unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'arquivo sumiu' });
    unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'arquivo sumiu' });
    expect(reload).toHaveBeenCalledTimes(1);

    // depois de recarregar, a marca da aba impede o ciclo
    create();
    unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'arquivo sumiu' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('sem service worker não escuta nem procura nada', () => {
    const service = create(false);

    versionUpdates.next(ready);
    becomeVisible();

    expect(service.available()).toBe(false);
    expect(checkForUpdate).not.toHaveBeenCalled();
  });
});
