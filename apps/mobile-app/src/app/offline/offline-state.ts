import { Injectable, signal } from '@angular/core';

/** Estado de frescor dos dados mostrados: `staleSince` é a data da última sincronização quando vêm da cópia local. */
@Injectable({ providedIn: 'root' })
export class OfflineState {
  readonly staleSince = signal<Date | null>(null);
  /** Cresce a cada alteração enviada ou enfileirada; os lembretes observam para reagendar. */
  readonly mutationCount = signal(0);

  /** Cresce a cada operação que foi para a fila no aparelho em vez de ir ao servidor. */
  readonly queuedCount = signal(0);

  /** Motivo da última operação enfileirada: sem conexão ou sistema em manutenção. */
  readonly lastQueueReason = signal<'offline' | 'maintenance'>('offline');

  /**
   * Cresce a cada escrita que o servidor recebeu (ou pode ter aplicado). Uma leitura que começou antes pode trazer
   * o dado anterior, então não vai para a cópia local. O que só foi enfileirado não conta: a sobreposição cobre.
   */
  readonly writes = signal(0);
  /** Quando foi a última dessas escritas (`Date.now()`); cópia anterior a isso mostraria o dado de antes. */
  lastWriteAt = 0;

  serverWrote(): void {
    this.writes.update((n) => n + 1);
    this.lastWriteAt = Date.now();
  }

  queued(reason: 'offline' | 'maintenance' = 'offline'): void {
    this.lastQueueReason.set(reason);
    this.queuedCount.update((n) => n + 1);
  }

  mutated(): void {
    this.mutationCount.update((n) => n + 1);
  }

  markStale(syncedAt: Date): void {
    this.staleSince.set(syncedAt);
  }

  markFresh(): void {
    this.staleSince.set(null);
  }

  /** Fim da sessão: o próximo usuário não herda a data de sincronização do anterior. */
  reset(): void {
    this.staleSince.set(null);
    this.lastWriteAt = 0;
  }
}
