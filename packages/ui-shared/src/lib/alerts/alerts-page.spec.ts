import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import type { FinancialAlert, FinancialAlertList } from '@gefinc/core-models';
import { AlertsApi } from '../api/alerts.api';
import { AlertsStore } from '../api/alerts-store.service';
import { APP_PATHS } from '../layout/app-paths';
import { AlertsPage } from './alerts-page';

const SAMPLE_ALERTS: FinancialAlert[] = [
  {
    id: 1,
    type: 'BUDGET_EXCEEDED',
    severity: 'CRITICAL',
    title: 'Orçamento estourado: Alimentação',
    message: 'Você gastou R$ 600,00 de R$ 500,00.',
    resourceType: 'BUDGET',
    resourceId: 10,
    referenceMonth: '2026-11',
    readAt: null,
    dismissedAt: null,
    createdAt: '2026-11-10T12:00:00Z',
  },
  {
    id: 2,
    type: 'CARD_CLOSING_SOON',
    severity: 'INFO',
    title: 'Fatura próxima do fechamento: Nubank',
    message: 'A fatura fecha em 2 dias.',
    resourceType: 'CARD_INVOICE',
    resourceId: 20,
    referenceMonth: '2026-11',
    readAt: '2026-11-10T13:00:00Z',
    dismissedAt: null,
    createdAt: '2026-11-10T11:00:00Z',
  },
];

describe('AlertsPage', () => {
  let fixture: ComponentFixture<AlertsPage>;
  let api: jest.Mocked<Pick<AlertsApi, 'list' | 'markRead' | 'dismiss'>>;
  let router: Router;

  beforeEach(async () => {
    api = {
      list: jest.fn().mockReturnValue(of<FinancialAlertList>({ unreadCount: 1, items: SAMPLE_ALERTS })),
      markRead: jest.fn().mockImplementation((id: number) =>
        of({ ...(SAMPLE_ALERTS.find((a) => a.id === id) ?? SAMPLE_ALERTS[0]), readAt: '2026-11-10T14:00:00Z' }),
      ),
      dismiss: jest.fn().mockImplementation((id: number) =>
        of({ ...(SAMPLE_ALERTS.find((a) => a.id === id) ?? SAMPLE_ALERTS[0]), dismissedAt: '2026-11-10T14:00:00Z' }),
      ),
    };

    await TestBed.configureTestingModule({
      imports: [AlertsPage],
      providers: [
        provideRouter([]),
        { provide: AlertsApi, useValue: api },
        {
          provide: APP_PATHS,
          useValue: {
            transactions: '/lancamentos',
            accounts: '/contas',
            budgets: '/orcamentos',
            invoices: '/faturas',
            cashflow: '/fluxo-de-caixa',
            alerts: '/alertas',
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    jest.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(AlertsPage);
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.inject(AlertsStore).reset();
  });

  it('renderiza alertas e filtra por não lidos', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('[data-testid^="alert-item-"]').length).toBe(2);

    const unreadTab = Array.from(el.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) =>
      b.textContent?.includes('Não lidos'),
    );
    unreadTab?.click();
    fixture.detectChanges();

    expect(el.querySelectorAll('[data-testid^="alert-item-"]').length).toBe(1);
    expect(el.textContent).toContain('Orçamento estourado: Alimentação');
  });

  it('marca como lido e navega ao clicar em Ver detalhes', () => {
    const el: HTMLElement = fixture.nativeElement;
    el.querySelector<HTMLButtonElement>('[data-testid="alert-open-1"]')?.click();
    fixture.detectChanges();

    expect(api.markRead).toHaveBeenCalledWith(1);
    expect(router.navigate).toHaveBeenCalledWith(['/orcamentos'], { queryParams: { month: '2026-11' } });
  });

  it('dispensa alerta removendo da lista', () => {
    const el: HTMLElement = fixture.nativeElement;
    el.querySelector<HTMLButtonElement>('[data-testid="alert-dismiss-1"]')?.click();
    fixture.detectChanges();

    expect(api.dismiss).toHaveBeenCalledWith(1);
    expect(el.querySelector('[data-testid="alert-item-1"]')).toBeNull();
  });
});
