import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Account, Goal, GoalsSummary } from '@gefinc/core-models';
import { API_BASE_URL } from '../api';
import { GoalsPage } from './goals-page';

const BASE = 'http://api.test';

const ACCOUNTS: Account[] = [
  {
    id: 1,
    name: 'Conta Principal',
    type: 'CHECKING',
    active: true,
    version: 0,
    openingBalance: '0.00',
    includeInBalance: true,
    holderType: 'PF',
    icon: 'bank',
  },
  {
    id: 2,
    name: 'Caixinha CDB',
    type: 'CHECKING',
    active: true,
    version: 0,
    openingBalance: '0.00',
    includeInBalance: false,
    holderType: 'PF',
    icon: 'piggy',
  },
];

const ACTIVE_GOAL: Goal = {
  id: 10,
  name: 'Reserva de Emergência',
  targetAmount: '10000.00',
  currentAmount: '2500.00',
  remainingAmount: '7500.00',
  progressPercent: 25,
  targetDate: '2027-06-30',
  linkedAccountId: 2,
  linkedAccountName: 'Caixinha CDB',
  linkedAccountIncludeInBalance: false,
  icon: 'shield',
  colorHex: '#16A34A',
  status: 'ACTIVE',
  monthsRemaining: 8,
  suggestedMonthlyContribution: '937.50',
  paceStatus: 'ON_TRACK',
  version: 0,
  createdAt: '2026-11-01T12:00:00Z',
};

const SUMMARY: GoalsSummary = {
  activeCount: 1,
  totalTarget: '10000.00',
  totalSaved: '2500.00',
  totalRemaining: '7500.00',
  overallProgressPercent: 25,
  items: [ACTIVE_GOAL],
};

describe('GoalsPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [GoalsPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: BASE },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  function flushInitial(): void {
    http.expectOne(`${BASE}/accounts?includeInactive=true`).flush(ACCOUNTS);
    http.expectOne(`${BASE}/categories`).flush([]);
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  }

  it('exibe consolidado das metas ativas, badge de conta fora do saldo e ritmo', () => {
    const fixture = TestBed.createComponent(GoalsPage);
    fixture.detectChanges();

    flushInitial();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="goals-summary-card"]')?.textContent).toContain('25%');
    expect(el.querySelector('[data-goal-id="10"]')?.textContent).toContain('Reserva de Emergência');
    expect(el.querySelector('[data-testid="outside-balance-badge"]')?.textContent).toContain(
      'Fora do Saldo Geral',
    );
    expect(el.querySelector('[data-pace="ON_TRACK"]')?.textContent).toContain('No ritmo');
  });

  it('troca de aba para Concluídas e recarrega com filtro status=COMPLETED', () => {
    const fixture = TestBed.createComponent(GoalsPage);
    fixture.detectChanges();
    flushInitial();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[data-testid="goals-tab-completed"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    http.expectOne(`${BASE}/goals?status=COMPLETED`).flush({
      ...SUMMARY,
      items: [],
    });
    fixture.detectChanges();

    expect(el.textContent).toContain('Nenhuma meta concluída');
  });

  it('registra resgate com valor negativo e transferencia opcional', () => {
    const fixture = TestBed.createComponent(GoalsPage);
    fixture.detectChanges();
    flushInitial();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[data-testid="contribute-goal-10"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const comp = fixture.componentInstance as unknown as {
      contributionMode: { set: (m: 'deposit' | 'withdraw') => void };
      contributionForm: { patchValue: (v: Record<string, string>) => void };
      saveContribution: () => void;
    };
    comp.contributionMode.set('withdraw');
    comp.contributionForm.patchValue({
      amount: '300.00',
      contributionDate: '2026-11-15',
      transferAccountId: '1',
      note: 'Imprevisto',
    });
    comp.saveContribution();

    const req = http.expectOne(`${BASE}/goals/10/contributions`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      amount: '-300.00',
      contributionDate: '2026-11-15',
      transferAccountId: 1,
      note: 'Imprevisto',
    });
    req.flush({
      id: 99,
      goalId: 10,
      amount: '-300.00',
      contributionDate: '2026-11-15',
      note: 'Imprevisto',
      transferId: 50,
      createdAt: '2026-11-15T12:00:00Z',
    });

    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('abre o historico de contribuicoes da meta', () => {
    const fixture = TestBed.createComponent(GoalsPage);
    fixture.detectChanges();
    flushInitial();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[data-testid="history-goal-10"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    http.expectOne(`${BASE}/goals/10/contributions`).flush([
      {
        id: 1,
        goalId: 10,
        amount: '2500.00',
        contributionDate: '2026-11-01',
        note: 'Saldo inicial',
        createdAt: '2026-11-01T12:00:00Z',
      },
    ]);
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="goal-history-list"]')?.textContent).toContain(
      'Saldo inicial',
    );
  });
});
