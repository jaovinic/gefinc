import { TestBed } from '@angular/core/testing';
import { SwRegistrationOptions } from '@angular/service-worker';
import { Capacitor } from '@capacitor/core';
import { providePwa, shouldRegisterServiceWorker } from './pwa.providers';

describe('registro do service worker', () => {
  const browser = { devMode: false, native: false, enabled: true };

  it('registra no navegador, com o build de produção', () => {
    expect(shouldRegisterServiceWorker(browser)).toBe(true);
  });

  it('nunca registra em plataforma nativa (o WebView do APK aceitaria o worker)', () => {
    expect(shouldRegisterServiceWorker({ ...browser, native: true })).toBe(false);
  });

  it('não registra em desenvolvimento', () => {
    expect(shouldRegisterServiceWorker({ ...browser, devMode: true })).toBe(false);
  });

  it('não registra com a opção do ambiente desligada', () => {
    expect(shouldRegisterServiceWorker({ ...browser, enabled: false })).toBe(false);
  });
});

describe('providePwa no build otimizado', () => {
  /** A opção que o Angular recebe, com a plataforma dada. */
  function enabledOn(native: boolean): boolean | undefined {
    jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(native);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [providePwa(false)] });
    return TestBed.inject(SwRegistrationOptions).enabled;
  }

  afterEach(() => jest.restoreAllMocks());

  it('liga o registro no navegador e desliga no aplicativo instalado', () => {
    expect(enabledOn(false)).toBe(true);
    expect(enabledOn(true)).toBe(false);
  });
});
