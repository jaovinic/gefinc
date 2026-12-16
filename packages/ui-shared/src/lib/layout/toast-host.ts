import { Component, inject } from '@angular/core';
import { NoticeService, type Toast } from '../api/notice.service';
import { Icon } from '../icons/icon';

/**
 * Região das confirmações discretas (salvo, pago, enviado). Fica uma vez em cada casca (web e app),
 * acima da barra de abas no celular. É uma região de status: leitores de tela anunciam sem tirar o foco.
 */
@Component({
  selector: 'gef-toast-host',
  imports: [Icon],
  template: `
    <div class="gef-toast-region" role="status" aria-live="polite" aria-atomic="false" data-testid="toast-region">
      @for (toast of notices.toasts(); track toast.id) {
        <div
          class="gef-toast"
          data-testid="toast"
          [class.border-gefinc-warning/40]="toast.tone === 'warning'"
          (mouseenter)="hold(toast)"
          (mouseleave)="release(toast)"
          (focusin)="hold(toast)"
          (focusout)="release(toast)"
        >
          <gef-icon
            class="shrink-0"
            [class.text-gefinc-warning]="toast.tone === 'warning'"
            [name]="toast.tone === 'warning' ? 'alert' : 'check'"
            [size]="18"
          />
          <span class="min-w-0 flex-1">{{ toast.message }}</span>
          @if (toast.undo) {
            <button type="button" class="gef-btn-sm border-gefinc-secondary/50 px-2 text-gefinc-secondary" (click)="notices.runUndo(toast.id)">Desfazer</button>
          }
          @if (toast.action; as action) {
            <button type="button" class="gef-btn-sm shrink-0 border-gefinc-secondary/50 px-2 text-gefinc-secondary" (click)="notices.runAction(toast.id)">{{ action.label }}</button>
          }
          <button type="button" class="min-h-11 min-w-11 shrink-0 text-gefinc-muted" aria-label="Fechar aviso" (click)="notices.dismissToast(toast.id)">
            <gef-icon name="close" [size]="16" />
          </button>
        </div>
      }
    </div>
  `,
})
export class ToastHost {
  protected readonly notices = inject(NoticeService);

  /** Só o aviso com atalho espera a pessoa: a confirmação comum segue o tempo dela. */
  protected hold(toast: Toast): void {
    if (toast.action) {
      this.notices.holdToast(toast.id);
    }
  }

  protected release(toast: Toast): void {
    if (toast.action) {
      this.notices.releaseToast(toast.id);
    }
  }
}
