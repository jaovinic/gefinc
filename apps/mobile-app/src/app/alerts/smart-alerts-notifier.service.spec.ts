import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { FinancialAlertList } from '@gefinc/core-models';
import { AlertsApi } from '@gefinc/ui-shared';
import { NOTIFICATIONS_PORT } from '../native/native-ports';
import { SMART_ALERT_NOTIFICATION_ID_MIN } from '../reminders/reminders.service';
import { SMART_ALERTS_STORAGE_KEY, SmartAlertsNotifierService } from './smart-alerts-notifier.service';

describe('SmartAlertsNotifierService', () => {
  const port = {
    permission: jest.fn(async () => 'granted' as const),
    requestPermission: jest.fn(async () => 'granted' as const),
    cancelAll: jest.fn(async () => undefined),
    cancelByIds: jest.fn(async () => undefined),
    pendingIds: jest.fn(async () => [] as number[]),
    schedule: jest.fn(async () => undefined),
    onTap: jest.fn(async () => undefined),
  };
  const list = jest.fn();
  let service: SmartAlertsNotifierService;

  beforeEach(() => {
    localStorage.clear();
    port.permission.mockReset().mockResolvedValue('granted');
    port.cancelByIds.mockClear();
    port.pendingIds.mockReset().mockResolvedValue([]);
    port.schedule.mockClear();
    list.mockReset();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AlertsApi, useValue: { list } },
        { provide: NOTIFICATIONS_PORT, useValue: port },
      ],
    });
    service = TestBed.inject(SmartAlertsNotifierService);
  });

  it('envia notificação local genérica (sem valores nem categorias) e não duplica o mesmo alerta', async () => {
    const response: FinancialAlertList = {
      unreadCount: 1,
      items: [
        {
          id: 42,
          type: 'BUDGET_EXCEEDED',
          severity: 'CRITICAL',
          title: 'Orçamento estourado: Alimentação',
          message: 'Você gastou R$ 1.250,00 de R$ 1.000,00.',
          resourceType: 'BUDGET',
          resourceId: 5,
          referenceMonth: '2026-11',
          readAt: null,
          dismissedAt: null,
          createdAt: '2026-11-10T12:00:00Z',
        },
      ],
    };
    list.mockReturnValue(of(response));

    const first = await service.syncAndNotify();
    expect(first).toBe(1);
    expect(port.schedule).toHaveBeenCalledTimes(1);

    const scheduled = port.schedule.mock.calls[0][0] as { id: number; title: string; body: string; route: string; channelId?: string }[];
    expect(scheduled[0].id).toBeGreaterThanOrEqual(SMART_ALERT_NOTIFICATION_ID_MIN);
    expect(scheduled[0].route).toBe('/alertas');
    expect(scheduled[0].channelId).toBe('alertas');
    // Privacidade na tela bloqueada: sem valores nem nomes de categorias
    expect(scheduled[0].title).not.toContain('Alimentação');
    expect(scheduled[0].body).not.toContain('1.250');
    expect(scheduled[0].body).not.toContain('Alimentação');

    // Segunda sincronização com o mesmo alerta não reagenda
    const second = await service.syncAndNotify();
    expect(second).toBe(0);
    expect(port.schedule).toHaveBeenCalledTimes(1);
  });

  it('clear limpa histórico local e cancela apenas notificações de alertas inteligentes', async () => {
    localStorage.setItem(SMART_ALERTS_STORAGE_KEY, JSON.stringify([42]));
    port.pendingIds.mockResolvedValue([202611101, SMART_ALERT_NOTIFICATION_ID_MIN + 42]);

    await service.clear();

    expect(localStorage.getItem(SMART_ALERTS_STORAGE_KEY)).toBeNull();
    expect(port.cancelByIds).toHaveBeenCalledWith([SMART_ALERT_NOTIFICATION_ID_MIN + 42]);
  });
});
