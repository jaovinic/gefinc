import { Injectable, inject } from '@angular/core';
import type { SessionEndReason } from '@gefinc/ui-shared';
import { CacheCrypto } from './cache-crypto';
import { CacheStore } from './cache-store';
import { DevicePreferences } from '../lock/device-preferences';
import { RemindersService } from '../reminders/reminders.service';
import { PendingQueue } from './pending-queue';
import { UserScope } from './user-scope';

/**
 * Limpeza dos dados locais quando a sessão termina (FR-033).
 *
 * - Sair ou excluir a conta: apaga a cópia local, a fila de operações, as preferências do aparelho, os
 *   lembretes agendados e a chave de cifra. A chave é única no aparelho: ela só sai quando nenhuma fila
 *   (de outro usuário, cuja sessão expirou) depende dela.
 * - Em qualquer caso: apaga os arquivos exportados (CSV e PDF) que ficaram no cache do app.
 * - Sessão perdida (expirada ou revogada): apaga só a cópia local, que se refaz sozinha. A fila e a
 *   chave ficam, para o mesmo usuário continuar de onde parou ao entrar de novo; os dados dela só são
 *   lidos com a chave e só pelo usuário a quem pertencem.
 */
@Injectable({ providedIn: 'root' })
export class LocalDataWipe {
  private readonly cache = inject(CacheStore);
  private readonly crypto = inject(CacheCrypto);
  private readonly queue = inject(PendingQueue);
  private readonly scope = inject(UserScope);
  private readonly prefs = inject(DevicePreferences);
  private readonly reminders = inject(RemindersService);

  async onSessionEnded(reason: SessionEndReason): Promise<void> {
    // Lido antes de qualquer espera: os tokens, de onde vem o usuário, são apagados logo depois desta chamada.
    const user = this.scope.id();
    await this.clearExports();
    if (reason === 'expired') {
      if (user) {
        await this.cache.clearUser(user);
      }
      return;
    }
    await this.cache.clearAll();
    await this.queue.discardAll(user);
    if (user) {
      await this.prefs.clear(user);
    }
    try {
      localStorage.removeItem('gefinc.mobile.notified-alerts');
    } catch {
      /* armazenamento indisponível */
    }
    await this.reminders.cancelAll();
    if (!(await this.queue.hasStored())) {
      await this.crypto.reset();
    }
  }

  private async clearExports(): Promise<void> {
    try {
      const { clearExportCache } = await import('../files/export-cache');
      await clearExportCache();
    } catch {
      /* plugin indisponível: o restante da limpeza não pode parar */
    }
  }
}
