import { EnvironmentProviders, Provider, inject, isDevMode, provideAppInitializer } from '@angular/core';
import { provideServiceWorker } from '@angular/service-worker';
import { Capacitor } from '@capacitor/core';
import { environment } from '../../environments/environment';
import { AppUpdateService } from './app-update.service';

/**
 * Só no navegador e no build otimizado. No APK os arquivos já vão dentro do aplicativo, e o WebView em
 * `https://localhost` aceitaria o worker, que passaria a servir a versão antiga depois de uma atualização.
 */
export function shouldRegisterServiceWorker(context: { devMode: boolean; native: boolean; enabled: boolean }): boolean {
  return !context.devMode && !context.native && context.enabled;
}

/** Abertura do PWA sem internet: registra o worker e passa a acompanhar as versões publicadas. */
export function providePwa(devMode = isDevMode()): (Provider | EnvironmentProviders)[] {
  return [
    provideServiceWorker('gefinc-sw.js', {
      enabled: shouldRegisterServiceWorker({
        devMode,
        native: Capacitor.isNativePlatform(),
        enabled: environment.serviceWorker,
      }),
      registrationStrategy: 'registerWhenStable:5000',
    }),
    // Criado já na abertura: o aviso de versão pronta pode chegar antes de a tela com a faixa existir.
    provideAppInitializer(() => void inject(AppUpdateService)),
  ];
}
