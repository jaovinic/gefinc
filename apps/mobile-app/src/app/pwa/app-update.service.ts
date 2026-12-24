import { DOCUMENT } from '@angular/common';
import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';
import { fromEvent } from 'rxjs';

export const PAGE_RELOAD = new InjectionToken<() => void>('PAGE_RELOAD', {
  providedIn: 'root',
  factory: () => () => window.location.reload(),
});

/** Marca da aba: já houve uma recarga por versão irrecuperável. */
const RECOVERED_KEY = 'gefinc.pwa.recovered';

/**
 * Versões do PWA. A nova é baixada em segundo plano e só é aplicada quando a pessoa pede: recarregar sozinho
 * perderia o que ela estivesse digitando. Sem service worker (APK, desenvolvimento) não faz nada.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private readonly updates = inject(SwUpdate, { optional: true });
  private readonly reload = inject(PAGE_RELOAD);
  private readonly document = inject(DOCUMENT);

  /** Há versão nova pronta para uso. */
  readonly available = signal(false);

  constructor() {
    const updates = this.updates;
    if (!updates?.isEnabled) {
      return;
    }
    updates.versionUpdates.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event.type === 'VERSION_READY') {
        this.available.set(true);
      }
    });
    updates.unrecoverable.pipe(takeUntilDestroyed()).subscribe(() => this.recover());
    // O PWA instalado fica dias aberto em segundo plano: procura versão nova quando a pessoa volta a ele.
    fromEvent(this.document, 'visibilitychange')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (this.document.visibilityState === 'visible') {
          void updates.checkForUpdate().catch(() => undefined); // sem conexão: tenta na próxima vez
        }
      });
  }

  /** Ativa a versão nova e recarrega. A fila de envio é gravada a cada mudança e sobrevive. */
  async apply(): Promise<void> {
    try {
      await this.updates?.activateUpdate();
    } catch {
      // A recarga já pega a versão mais nova que o worker tiver.
    }
    this.reload();
  }

  /** Arquivos da versão em uso sumiram do cache e do servidor: recarrega, uma vez só, para não entrar em ciclo. */
  private recover(): void {
    try {
      if (sessionStorage.getItem(RECOVERED_KEY)) {
        return;
      }
      sessionStorage.setItem(RECOVERED_KEY, '1');
    } catch {
      return; // sem onde marcar, não há como garantir uma recarga só
    }
    this.reload();
  }
}
