import { Injectable, inject } from '@angular/core';
import { AlertsApi, NoticeService } from '@gefinc/ui-shared';
import { firstValueFrom } from 'rxjs';
import { NOTIFICATIONS_PORT } from '../native/native-ports';
import { SMART_ALERT_NOTIFICATION_ID_MIN } from '../reminders/reminders.service';

export const SMART_ALERTS_STORAGE_KEY = 'gefinc.mobile.notified-alerts';
const MAX_TRACKED_IDS = 200;

/**
 * Dispara notificações locais no aparelho quando surgem novos alertas inteligentes não lidos.
 *
 * Privacidade (FR-003 / LGPD): o título e o corpo são sempre genéricos (sem valores monetários,
 * categorias ou nomes de estabelecimentos) para proteção na tela bloqueada.
 */
@Injectable({ providedIn: 'root' })
export class SmartAlertsNotifierService {
  private readonly api = inject(AlertsApi);
  private readonly port = inject(NOTIFICATIONS_PORT);
  private readonly notices = inject(NoticeService);

  async syncAndNotify(): Promise<number> {
    let response;
    try {
      response = await firstValueFrom(this.api.list({ includeRead: false, includeDismissed: false }));
    } catch {
      return 0;
    }
    this.notices.unreadAlertsCount.set(response.unreadCount);
    if ((await this.port.permission()) !== 'granted') {
      return 0;
    }
    const seen = readSeenIds();
    const fresh = response.items.filter((a) => !a.readAt && !a.dismissedAt && !seen.has(a.id));
    if (fresh.length === 0) {
      return 0;
    }

    const newestId = fresh[0].id;
    const notifId = SMART_ALERT_NOTIFICATION_ID_MIN + (newestId % 99_999_999);
    const body =
      fresh.length === 1
        ? 'Você tem 1 novo alerta inteligente. Abra o app para ver detalhes.'
        : `Você tem ${fresh.length} novos alertas inteligentes. Abra o app para ver detalhes.`;

    await this.port.schedule([
      {
        id: notifId,
        at: new Date(Date.now() + 1_000),
        title: 'GEFINC · Alerta financeiro',
        body,
        route: '/alertas',
        channelId: 'alertas',
      },
    ]);

    for (const item of fresh) {
      seen.add(item.id);
    }
    writeSeenIds(seen);
    return fresh.length;
  }

  async clear(): Promise<void> {
    this.notices.unreadAlertsCount.set(0);
    clearSeenSmartAlertIds();
    const ids = (await this.port.pendingIds()).filter((id) => id >= SMART_ALERT_NOTIFICATION_ID_MIN);
    if (ids.length > 0) {
      await this.port.cancelByIds(ids);
    }
  }
}

export function clearSeenSmartAlertIds(): void {
  try {
    localStorage.removeItem(SMART_ALERTS_STORAGE_KEY);
  } catch {
    /* armazenamento indisponível */
  }
}

function readSeenIds(): Set<number> {
  try {
    const raw = localStorage.getItem(SMART_ALERTS_STORAGE_KEY);
    if (!raw) {
      return new Set();
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return new Set();
    }
    return new Set(parsed.filter((v): v is number => typeof v === 'number'));
  } catch {
    return new Set();
  }
}

function writeSeenIds(ids: Set<number>): void {
  try {
    const trimmed = Array.from(ids).slice(-MAX_TRACKED_IDS);
    localStorage.setItem(SMART_ALERTS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    /* armazenamento indisponível */
  }
}
