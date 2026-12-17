import { Injectable, signal } from '@angular/core';
import type { UserNotice } from '@gefinc/core-models';

/** Confirmação discreta (toast), opcionalmente com uma ação (desfazer ou um atalho). */
export interface Toast {
  readonly id: number;
  readonly message: string;
  readonly undo?: () => void;
  readonly action?: { readonly label: string; readonly run: () => void };
  /** `warning`: um aviso que pede atenção (ícone e borda de alerta) em vez da confirmação. */
  readonly tone?: 'warning';
  readonly durationMs: number;
}

export type ToastOptions = Partial<Pick<Toast, 'undo' | 'action' | 'tone' | 'durationMs'>>;

const TOAST_MS = 6000;

/**
 * Janela de coalescência de `dataChanged()`: o primeiro aviso passa na hora; os que chegam dentro da janela
 * viram um só ao final dela. Evita recargas em cascata (aquecimento da cópia local, leituras tardias, envio da
 * fila) sem atrasar a atualização depois de uma ação do usuário, que recarrega a tela direto.
 */
export const DATA_CHANGED_COALESCE_MS = 1500;
const MAX_TOASTS = 3;

/** Avisos globais da interface (ex.: conflito de edição entre dispositivos). */
@Injectable({ providedIn: 'root' })
export class NoticeService {
  readonly message = signal<string | null>(null);
  /** Aviso de entrega única (ex.: exclusão cancelada pelo administrador). */
  readonly userNotice = signal<UserNotice | null>(null);
  /** Cresce a cada `409 STALE_VERSION`; as telas observam para recarregar o registro. */
  readonly staleVersionCount = signal(0);

  /** Cresce quando os dados mudaram por fora da tela (ex.: operações pendentes enviadas); as telas recarregam. */
  readonly dataChangedCount = signal(0);
  /** Contagem leve de alertas inteligentes não lidos (espelhada por AlertsStore para o badge no cabeçalho). */
  readonly unreadAlertsCount = signal(0);

  /** Confirmações discretas na tela (salvo, pago, enviado); somem sozinhas e podem oferecer "Desfazer". */
  readonly toasts = signal<Toast[]>([]);
  private nextToastId = 1;

  private readonly toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

  /** Mostra uma confirmação por alguns segundos; mantém no máximo 3, descartando as mais antigas. */
  toast(message: string, options: ToastOptions = {}): number {
    const id = this.nextToastId++;
    const durationMs = options.durationMs ?? TOAST_MS;
    this.toasts.update((list) => [...list, { ...options, id, message, durationMs }].slice(-MAX_TOASTS));
    this.startToastTimer(id, durationMs);
    return id;
  }

  dismissToast(id: number): void {
    this.holdToast(id);
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  /** Para a contagem enquanto a pessoa está no aviso (ponteiro ou foco), para a ação não sumir na hora do uso. */
  holdToast(id: number): void {
    clearTimeout(this.toastTimers.get(id));
    this.toastTimers.delete(id);
  }

  /** Volta a contar (do início) depois de `holdToast`. */
  releaseToast(id: number): void {
    const toast = this.toasts().find((t) => t.id === id);
    if (toast) {
      this.holdToast(id);
      this.startToastTimer(id, toast.durationMs);
    }
  }

  private startToastTimer(id: number, durationMs: number): void {
    this.toastTimers.set(
      id,
      setTimeout(() => this.dismissToast(id), durationMs),
    );
  }

  runUndo(id: number): void {
    const toast = this.toasts().find((t) => t.id === id);
    this.dismissToast(id);
    toast?.undo?.();
  }

  runAction(id: number): void {
    const toast = this.toasts().find((t) => t.id === id);
    this.dismissToast(id);
    toast?.action?.run();
  }

  private coalescing = false;
  private changedWhileCoalescing = false;

  dataChanged(): void {
    if (this.coalescing) {
      this.changedWhileCoalescing = true;
      return;
    }
    this.dataChangedCount.update((n) => n + 1);
    this.coalescing = true;
    setTimeout(() => {
      this.coalescing = false;
      if (this.changedWhileCoalescing) {
        this.changedWhileCoalescing = false;
        this.dataChanged();
      }
    }, DATA_CHANGED_COALESCE_MS);
  }

  staleVersion(): void {
    this.message.set(
      'Este registro foi alterado em outro dispositivo. Mostramos a versão mais recente; revise antes de salvar de novo.',
    );
    this.staleVersionCount.update((n) => n + 1);
  }

  setUserNotice(notice: UserNotice | null): void {
    this.userNotice.set(notice);
    if (notice) {
      this.message.set(notice.message);
    }
  }

  dismiss(): void {
    this.message.set(null);
    this.userNotice.set(null);
  }
}
