import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import type { FinancialAlert } from '@gefinc/core-models';
import { AlertsApi, type ListAlertsOptions } from './alerts.api';
import { NoticeService } from './notice.service';
import { SessionService } from './session.service';
import { messageFor, toProblem } from './problem';

/**
 * Estado leve e compartilhado dos alertas inteligentes (badge de não lidos + lista).
 * Recarrega automaticamente quando `NoticeService.dataChangedCount()` muda após a primeira carga.
 */
@Injectable({ providedIn: 'root' })
export class AlertsStore {
  private readonly api = inject(AlertsApi);
  private readonly notices = inject(NoticeService);
  private readonly session = inject(SessionService, { optional: true });

  readonly alerts = signal<FinancialAlert[]>([]);
  readonly unreadCount = signal(0);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  private active = false;
  private lastOptions: ListAlertsOptions = {};

  constructor() {
    effect(() => {
      const tick = this.notices.dataChangedCount();
      if (tick > 0 && untracked(() => this.active)) {
        untracked(() => this.refresh(this.lastOptions));
      }
    });

    let wasAuthenticated = this.session?.authenticated() ?? false;
    effect(() => {
      const authenticated = this.session?.authenticated() ?? false;
      if (wasAuthenticated && !authenticated) {
        untracked(() => this.reset());
      }
      wasAuthenticated = authenticated;
    });
  }

  refresh(options: ListAlertsOptions = {}): void {
    this.active = true;
    this.lastOptions = options;
    this.loading.set(true);
    this.error.set(null);
    this.api.list(options).subscribe({
      next: (res) => {
        this.alerts.set(res.items);
        this.setUnread(res.unreadCount);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(messageFor(toProblem(err)));
      },
    });
  }

  markRead(id: number): void {
    this.api.markRead(id).subscribe({
      next: (updated) => {
        let wasUnread = false;
        this.alerts.update((list) =>
          list.map((item) => {
            if (item.id === id) {
              wasUnread = !item.readAt && !item.dismissedAt;
              return updated;
            }
            return item;
          }),
        );
        if (wasUnread) {
          this.setUnread(Math.max(0, this.unreadCount() - 1));
        }
      },
      error: (err: unknown) => this.error.set(messageFor(toProblem(err))),
    });
  }

  dismiss(id: number): void {
    this.api.dismiss(id).subscribe({
      next: () => {
        const target = this.alerts().find((a) => a.id === id);
        this.alerts.update((list) => list.filter((item) => item.id !== id));
        if (target && !target.readAt && !target.dismissedAt) {
          this.setUnread(Math.max(0, this.unreadCount() - 1));
        }
      },
      error: (err: unknown) => this.error.set(messageFor(toProblem(err))),
    });
  }

  reset(): void {
    this.active = false;
    this.lastOptions = {};
    this.alerts.set([]);
    this.setUnread(0);
    this.loading.set(false);
    this.error.set(null);
  }

  private setUnread(count: number): void {
    this.unreadCount.set(count);
    this.notices.unreadAlertsCount.set(count);
  }
}
