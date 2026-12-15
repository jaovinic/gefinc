import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Account, Goal, GoalsSummary } from '@gefinc/core-models';
import { API_BASE_URL, NoticeService } from '../api';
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

  type Page = {
    contributionForm: { patchValue: (v: Record<string, unknown>) => void };
    goalForm: { patchValue: (v: Record<string, unknown>) => void };
    saveContribution: () => void;
    saveGoal: () => void;
    startCreate: () => void;
    startEdit: (g: Goal) => void;
    openContribute: (g: Goal) => void;
    openHistory: (g: Goal) => void;
    closeHistory: () => void;
    closeContribute: () => void;
    closeForm: () => void;
    onMenuAction: (g: Goal, id: string) => void;
    confirmDelete: () => void;
    formOpen: () => boolean;
    contributeGoal: () => Goal | null;
    deletingGoal: () => Goal | null;
  };

  function render() {
    const fixture = TestBed.createComponent(GoalsPage);
    fixture.detectChanges();
    flushInitial();
    fixture.detectChanges();
    return {
      fixture,
      el: fixture.nativeElement as HTMLElement,
      page: fixture.componentInstance as unknown as Page,
    };
  }

  const CONTRIBUTIONS = `${BASE}/goals/10/contributions`;

  function fillContribution(page: Page, amount = '100.00'): void {
    page.openContribute(ACTIVE_GOAL);
    page.contributionForm.patchValue({ amount, contributionDate: '2026-11-15' });
  }

  function problem(status: number, extra: Record<string, unknown> = {}) {
    return [{ status, ...extra }, { status, statusText: 'Erro' }] as const;
  }

  it('reenvia o aporte com a mesma chave após falha de rede e usa chave nova após 422', () => {
    const { page } = render();
    fillContribution(page);

    page.saveContribution();
    const first = http.expectOne(CONTRIBUTIONS);
    const key = first.request.headers.get('Idempotency-Key');
    expect(key).toBeTruthy();
    first.error(new ProgressEvent('error'));

    page.saveContribution();
    const second = http.expectOne(CONTRIBUTIONS);
    expect(second.request.headers.get('Idempotency-Key')).toBe(key);
    second.flush(...problem(409, { code: 'IDEMPOTENCY_IN_PROGRESS' }));

    page.saveContribution();
    const third = http.expectOne(CONTRIBUTIONS);
    expect(third.request.headers.get('Idempotency-Key')).toBe(key);
    third.flush(...problem(422, { code: 'VALIDATION_ERROR' }));

    page.saveContribution();
    const fourth = http.expectOne(CONTRIBUTIONS);
    expect(fourth.request.headers.get('Idempotency-Key')).not.toBe(key);
    fourth.flush({});
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('mantém a chave quando o reenvio é recusado com 401 ou 429', () => {
    const { page } = render();
    fillContribution(page);

    page.saveContribution();
    const first = http.expectOne(CONTRIBUTIONS);
    const key = first.request.headers.get('Idempotency-Key');
    first.error(new ProgressEvent('error'));

    page.saveContribution();
    http.expectOne(CONTRIBUTIONS).flush(...problem(429, { code: 'TOO_MANY_REQUESTS' }));

    page.saveContribution();
    const third = http.expectOne(CONTRIBUTIONS);
    expect(third.request.headers.get('Idempotency-Key')).toBe(key);
    third.flush(...problem(401, { code: 'UNAUTHENTICATED' }));

    page.saveContribution();
    const fourth = http.expectOne(CONTRIBUTIONS);
    expect(fourth.request.headers.get('Idempotency-Key')).toBe(key);
    fourth.flush({});
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('avisa quando o aporte reenviado já tinha sido registrado e libera um novo igual', () => {
    const { page } = render();
    const notices = TestBed.inject(NoticeService);
    fillContribution(page);
    page.saveContribution();
    const first = http.expectOne(CONTRIBUTIONS);
    const key = first.request.headers.get('Idempotency-Key');
    first.error(new ProgressEvent('error'));
    page.closeContribute();

    fillContribution(page);
    page.saveContribution();
    const replayed = http.expectOne(CONTRIBUTIONS);
    expect(replayed.request.headers.get('Idempotency-Key')).toBe(key);
    replayed.flush({}, { status: 201, statusText: 'Created', headers: { 'Idempotent-Replayed': 'true' } });
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    expect(notices.toasts().at(-1)?.message).toContain('já havia sido registrado');

    fillContribution(page);
    page.saveContribution();
    const another = http.expectOne(CONTRIBUTIONS);
    expect(another.request.headers.get('Idempotency-Key')).not.toBe(key);
    another.flush({});
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    expect(notices.toasts().at(-1)?.message).toBe('Aporte registrado.');
  });

  it('limpa o erro do servidor ao editar o campo ou alternar entre aportar e resgatar', () => {
    const { fixture, el, page } = render();
    const rejected = () =>
      http.expectOne(CONTRIBUTIONS).flush(
        ...problem(422, {
          detail: 'Há campos inválidos.',
          errors: [{ field: 'amount', message: 'Valor acima do saldo.' }],
        }),
      );
    const fieldError = () => el.querySelector('[data-testid="error-amount"]');
    const alert = () => el.querySelector('form [role="alert"].gef-alert-error');

    fillContribution(page);
    page.saveContribution();
    rejected();
    fixture.detectChanges();
    page.contributionForm.patchValue({ note: 'outro campo' });
    fixture.detectChanges();
    expect(fieldError()).not.toBeNull();

    page.contributionForm.patchValue({ amount: '50.00' });
    fixture.detectChanges();
    expect(fieldError()).toBeNull();
    expect(alert()).toBeNull();

    page.saveContribution();
    rejected();
    fixture.detectChanges();
    expect(fieldError()).not.toBeNull();

    (el.querySelector('[data-testid="mode-withdraw"] input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(fieldError()).toBeNull();
    expect(alert()).toBeNull();
  });

  it('no formulário da meta, o erro do servidor sai ao corrigir o campo e o alerta sai com o último', () => {
    const { fixture, el, page } = render();
    const fieldError = (field: string) => el.querySelector(`[data-testid="error-${field}"]`);
    const alert = () => el.querySelector('form [role="alert"].gef-alert-error');

    page.startEdit(ACTIVE_GOAL);
    page.saveGoal();
    http.expectOne(`${BASE}/goals/10`).flush(
      ...problem(422, {
        detail: 'Há campos inválidos.',
        errors: [
          { field: 'name', message: 'Já existe uma meta com este nome.' },
          { field: 'targetAmount', message: 'Valor-alvo abaixo do já guardado.' },
        ],
      }),
    );
    fixture.detectChanges();
    expect(fieldError('name')).not.toBeNull();
    expect(alert()).not.toBeNull();

    page.goalForm.patchValue({ name: 'Outro nome' });
    fixture.detectChanges();
    expect(fieldError('name')).toBeNull();
    expect(fieldError('targetAmount')).not.toBeNull();
    expect(alert()).not.toBeNull();

    page.goalForm.patchValue({ targetAmount: '20000.00' });
    fixture.detectChanges();
    expect(fieldError('targetAmount')).toBeNull();
    expect(alert()).toBeNull();
  });

  it('mostra no campo de valor o motivo enviado pelo servidor', () => {
    const { fixture, el, page } = render();
    fillContribution(page);
    page.saveContribution();
    http.expectOne(CONTRIBUTIONS).flush(
      ...problem(422, {
        code: 'VALIDATION_ERROR',
        detail: 'Há campos inválidos.',
        errors: [{ field: 'amount', message: 'O resgate não pode exceder o saldo acumulado da meta.' }],
      }),
    );
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="error-amount"]')?.textContent).toContain(
      'O resgate não pode exceder o saldo acumulado',
    );
  });

  it('leva erro de conta de origem ao seletor de transferência e erro sem campo ao alerta', () => {
    const { fixture, el, page } = render();
    fillContribution(page);
    page.saveContribution();
    http.expectOne(CONTRIBUTIONS).flush(
      ...problem(422, { errors: [{ field: 'fromAccountId', message: 'Conta de origem inativa.' }] }),
    );
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="error-transferAccountId"]')?.textContent).toContain(
      'Conta de origem inativa.',
    );

    page.saveContribution();
    http.expectOne(CONTRIBUTIONS).flush(
      ...problem(422, { detail: 'Há campos inválidos.', errors: [{ field: 'outro', message: 'Motivo sem campo.' }] }),
    );
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"].gef-alert-error')?.textContent).toContain('Motivo sem campo.');
  });

  it('ignora a resposta antiga ao trocar de aba depressa', () => {
    const { fixture, el } = render();
    (el.querySelector('[data-testid="goals-tab-completed"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const completed = http.expectOne(`${BASE}/goals?status=COMPLETED`);
    (el.querySelector('[data-testid="goals-tab-archived"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne(`${BASE}/goals?status=ARCHIVED`).flush({ ...SUMMARY, items: [] });
    completed.flush(SUMMARY);
    fixture.detectChanges();

    expect(el.textContent).toContain('Nenhuma meta arquivada');
    expect(el.querySelector('[data-goal-id="10"]')).toBeNull();
  });

  it('ignora o histórico de uma meta já fechada', () => {
    const { fixture, el, page } = render();
    page.openHistory(ACTIVE_GOAL);
    const old = http.expectOne(CONTRIBUTIONS);
    page.closeHistory();
    page.openHistory({ ...ACTIVE_GOAL, id: 11 });
    http.expectOne(`${BASE}/goals/11/contributions`).flush([]);
    old.flush([
      { id: 1, goalId: 10, amount: '1.00', contributionDate: '2026-11-01', note: 'Antigo', createdAt: '2026-11-01T12:00:00Z' },
    ]);
    fixture.detectChanges();

    expect(el.textContent).not.toContain('Antigo');
  });

  it('recarregar depois do aporte não mostra esqueleto nem recria o botão', () => {
    const { fixture, el, page } = render();
    const button = el.querySelector('[data-testid="contribute-goal-10"]');
    fillContribution(page);
    page.saveContribution();
    http.expectOne(CONTRIBUTIONS).flush({});
    fixture.detectChanges();

    expect(el.querySelector('gef-loading')).toBeNull();
    expect(el.querySelector('[data-testid="contribute-goal-10"]')).toBe(button);
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('envia o ícone padrão quando a edição o limpa', () => {
    const { page } = render();
    page.startEdit(ACTIVE_GOAL);
    page.goalForm.patchValue({ icon: null });
    page.saveGoal();
    const req = http.expectOne(`${BASE}/goals/10`);
    expect(req.request.body.icon).toBe('piggy');
    req.flush(ACTIVE_GOAL);
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('fecha o formulário e recarrega quando a versão está desatualizada', () => {
    const { fixture, el, page } = render();
    page.startEdit(ACTIVE_GOAL);
    page.saveGoal();
    http.expectOne(`${BASE}/goals/10`).flush(...problem(409, { code: 'STALE_VERSION' }));
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    fixture.detectChanges();

    expect(page.formOpen()).toBe(false);
    expect(el.querySelector('.gef-alert-error')?.textContent).toContain('alterada em outro dispositivo');
  });

  it('não fecha os painéis com salvamento em andamento', () => {
    const { page } = render();
    page.startEdit(ACTIVE_GOAL);
    page.saveGoal();
    page.closeForm();
    expect(page.formOpen()).toBe(true);
    http.expectOne(`${BASE}/goals/10`).flush(ACTIVE_GOAL);
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);

    fillContribution(page);
    page.saveContribution();
    page.closeContribute();
    expect(page.contributeGoal()).not.toBeNull();
    http.expectOne(CONTRIBUTIONS).flush({});
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('mantém o diálogo aberto com a falha da exclusão', () => {
    const { fixture, el, page } = render();
    page.onMenuAction(ACTIVE_GOAL, 'delete');
    fixture.detectChanges();
    page.confirmDelete();
    http.expectOne(`${BASE}/goals/10`).flush(...problem(500));
    fixture.detectChanges();

    expect(page.deletingGoal()).not.toBeNull();
    expect(el.querySelector('[data-testid="confirm-error"]')).not.toBeNull();
  });

  it('recarrega quando os dados mudam por fora da tela', () => {
    const { fixture } = render();
    TestBed.inject(NoticeService).dataChanged();
    fixture.detectChanges();
    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('dá nome acessível aos campos dos painéis', () => {
    const { fixture, el, page } = render();
    const selectName = (button: Element) =>
      (button.getAttribute('aria-labelledby') ?? '')
        .split(' ')
        .map((id) => el.querySelector(`#${id}`)?.textContent?.trim() ?? '')
        .join(' ');
    const moneyNames = () =>
      [...el.querySelectorAll('gef-money-input input')].map((i) => i.getAttribute('aria-label'));

    page.startCreate();
    fixture.detectChanges();
    expect(moneyNames()).toEqual(['Valor-alvo', 'Valor inicial (opcional)']);
    expect(selectName(el.querySelector('gef-select button') as Element)).toContain(
      'Conta de reserva vinculada',
    );
    page.closeForm();

    page.openContribute(ACTIVE_GOAL);
    fixture.detectChanges();
    expect(moneyNames()).toEqual(['Valor']);
    expect(selectName(el.querySelector('gef-select button') as Element)).toContain('Transferir da conta');
  });
});
