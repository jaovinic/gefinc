import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { FinancialAlertList } from '@gefinc/core-models';
import { AlertsApi } from './alerts.api';
import { AlertsStore } from './alerts-store.service';
import { API_BASE_URL, CLIENT_KIND } from './api.tokens';
import { NoticeService } from './notice.service';
import { SessionService } from './session.service';
import { MemoryTokenStore, TokenStore } from './token-store';

const SAMPLE_LIST: FinancialAlertList = {
  unreadCount: 1,
  items: [
    {
      id: 7,
      type: 'BUDGET_EXCEEDED',
      severity: 'CRITICAL',
      title: 'Orçamento estourado: Alimentação',
      message: 'Você gastou R$ 900,00 de R$ 800,00.',
      resourceType: 'BUDGET',
      resourceId: 3,
      referenceMonth: '2026-11',
      readAt: null,
      dismissedAt: null,
      createdAt: '2026-11-10T12:00:00Z',
    },
  ],
};

describe('AlertsStore', () => {
  it('limpa alertas em memória e badge automaticamente quando a sessão encerra (logout / 401 / exclusão)', () => {
    const list = jest.fn(() => of(SAMPLE_LIST));

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: 'http://api.test/api/v1' },
        { provide: CLIENT_KIND, useValue: 'mobile' },
        { provide: TokenStore, useClass: MemoryTokenStore },
        { provide: AlertsApi, useValue: { list } },
      ],
    });

    const session = TestBed.inject(SessionService);
    const store = TestBed.inject(AlertsStore);
    const notices = TestBed.inject(NoticeService);

    session.adopt({ accessToken: 'tok-a', refreshToken: 'ref-a', expiresIn: 900 });
    store.refresh();
    TestBed.flushEffects();

    expect(store.alerts()).toHaveLength(1);
    expect(store.unreadCount()).toBe(1);
    expect(notices.unreadAlertsCount()).toBe(1);

    session.expire();
    TestBed.flushEffects();

    expect(session.authenticated()).toBe(false);
    expect(store.alerts()).toEqual([]);
    expect(store.unreadCount()).toBe(0);
    expect(notices.unreadAlertsCount()).toBe(0);
    expect(store.error()).toBeNull();

    // Não deve recarregar após reset mesmo se dataChangedCount incrementar
    list.mockClear();
    notices.dataChangedCount.update((n) => n + 1);
    TestBed.flushEffects();
    expect(list).not.toHaveBeenCalled();
  });

  it('reseta automaticamente na transição authenticated: true -> false', () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: 'http://api.test/api/v1' },
        { provide: CLIENT_KIND, useValue: 'mobile' },
        { provide: TokenStore, useClass: MemoryTokenStore },
        { provide: AlertsApi, useValue: { list: () => of(SAMPLE_LIST) } },
      ],
    });

    const session = TestBed.inject(SessionService);
    const store = TestBed.inject(AlertsStore);

    session.adopt({ accessToken: 'tok-a', refreshToken: 'ref-a', expiresIn: 900 });
    TestBed.flushEffects();
    store.refresh();
    expect(session.authenticated()).toBe(true);
    expect(store.alerts()).toHaveLength(1);

    session.authenticated.set(false);
    TestBed.flushEffects();

    expect(store.alerts()).toEqual([]);
    expect(store.unreadCount()).toBe(0);
  });
});
