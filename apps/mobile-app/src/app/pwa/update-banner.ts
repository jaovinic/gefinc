import { Component, inject } from '@angular/core';
import { Icon } from '@gefinc/ui-shared';
import { SyncEngine } from '../offline/sync-engine';
import { AppUpdateService } from './app-update.service';

/** Faixa do PWA quando há versão nova publicada. No APK nunca aparece. */
@Component({
  selector: 'gef-update-banner',
  host: { class: 'block' },
  imports: [Icon],
  template: `
    @if (update.available()) {
      <div
        data-testid="update-banner"
        class="flex flex-wrap items-center justify-between gap-2 border-b border-gefinc-border bg-(--glass-bg) px-4 py-2 text-caption"
        role="status"
      >
        <p class="flex items-center gap-2">
          <gef-icon name="download" [size]="16" class="shrink-0" />
          Nova versão disponível.
        </p>
        <button type="button" class="gef-btn-secondary gef-btn-sm" [disabled]="engine.syncing()" (click)="update.apply()">Atualizar</button>
      </div>
    }
  `,
})
export class UpdateBanner {
  protected readonly update = inject(AppUpdateService);
  protected readonly engine = inject(SyncEngine);
}
