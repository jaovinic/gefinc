import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { Account, Goal, GoalAutoContribution, GoalContribution, GoalsSummary } from '@gefinc/core-models';
import { isoToBR } from '@gefinc/utils';
import { API_BASE_URL, NoticeService } from '../api';
import { AutoContributionSheet } from './auto-contribution-sheet';
import { GoalsPage } from './goals-page';
import { serverTodayIso } from './server-today';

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
  icon: 'shield',
  colorHex: '#16A34A',
  status: 'ACTIVE',
  monthsRemaining: 8,
  suggestedMonthlyContribution: '937.50',
  paceStatus: 'ON_TRACK',
  externalAmount: '0.00',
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

  it('exibe consolidado das metas ativas, o guardado fora do Saldo Geral e o ritmo, sem vínculo de conta', () => {
    const fixture = TestBed.createComponent(GoalsPage);
    fixture.detectChanges();

    flushInitial();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="goals-summary-card"]')?.textContent).toContain('25%');
    expect(el.querySelector('[data-goal-id="10"]')?.textContent).toContain('Reserva de Emergência');
    expect(el.querySelector('[data-testid="goals-outside-balance"]')?.textContent).toContain('R$ 2.500,00');
    const outside = el.querySelector('[data-testid="goals-outside-balance"]');
    expect(outside?.textContent).toContain('estão guardados nas metas ativas e não entram no Saldo Geral');
    expect(outside?.textContent).toContain('resgate para uma conta');
    expect(outside?.querySelector('gef-icon')).not.toBeNull();
    expect(el.querySelector('[data-testid="outside-balance-badge"]')).toBeNull();
    expect(el.querySelector('[data-goal-id="10"]')?.textContent).not.toContain('Conta:');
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

  it('registra resgate com valor negativo, conta de destino e sem data nem transferência', () => {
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
    comp.contributionForm.patchValue({ amount: '300.00', accountId: '1', note: 'Imprevisto' });
    comp.saveContribution();

    const req = http.expectOne(`${BASE}/goals/10/contributions`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ amount: '-300.00', accountId: 1, note: 'Imprevisto' });
    req.flush({
      id: 99,
      goalId: 10,
      amount: '-300.00',
      contributionDate: '2026-11-15',
      note: 'Imprevisto',
      accountId: 1,
      accountName: 'Conta Principal',
      funding: 'ACCOUNT',
      origin: 'MANUAL',
      createdAt: '2026-11-15T12:00:00Z',
    });

    http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
  });

  it('abre o historico de contribuicoes da meta, com a conta e a origem, sem indicador de transferência', () => {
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
        note: 'Abertura',
        funding: 'EXTERNAL',
        origin: 'INITIAL',
        createdAt: '2026-11-01T12:00:00Z',
      },
      {
        id: 2,
        goalId: 10,
        amount: '-100.00',
        contributionDate: '2026-11-05',
        accountId: 1,
        accountName: 'Conta Principal',
        funding: 'ACCOUNT',
        origin: 'MANUAL',
        createdAt: '2026-11-05T12:00:00Z',
      },
    ]);
    fixture.detectChanges();

    const list = el.querySelector('[data-testid="goal-history-list"]')?.textContent ?? '';
    expect(list).toContain('Abertura');
    expect(list).toContain('Saldo inicial');
    expect(list).toContain('Sem conta');
    expect(list).toContain('Resgate');
    expect(list).toContain('Conta Principal');
    expect(list).not.toContain('Transferência');
  });

  type Page = {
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
    askDeleteEntry: (e: GoalContribution) => void;
    confirmDeleteEntry: () => void;
    closeDeleteEntry: () => void;
    selectContributionMode: (mode: 'deposit' | 'withdraw') => void;
    savingContribution: { set: (v: boolean) => void };
    contributionForm: {
      patchValue: (v: Record<string, unknown>) => void;
      getRawValue: () => { accountId: string };
    };
    formOpen: () => boolean;
    contributeGoal: () => Goal | null;
    deletingGoal: () => Goal | null;
    deletingEntry: () => GoalContribution | null;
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
    page.contributionForm.patchValue({ amount, accountId: '1' });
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

  it('leva o erro da conta ao seletor de conta e o erro sem campo ao alerta', () => {
    const { fixture, el, page } = render();
    fillContribution(page);
    page.saveContribution();
    http.expectOne(CONTRIBUTIONS).flush(
      ...problem(422, { errors: [{ field: 'accountId', message: 'Conta inativa.' }] }),
    );
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="error-accountId"]')?.textContent).toContain('Conta inativa.');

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
    expect(el.querySelector('gef-select')).toBeNull();
    page.closeForm();

    page.openContribute(ACTIVE_GOAL);
    fixture.detectChanges();
    expect(moneyNames()).toEqual(['Valor']);
    expect(selectName(el.querySelector('gef-select button') as Element)).toContain('Aportar da conta');
    page.selectContributionMode('withdraw');
    fixture.detectChanges();
    expect(selectName(el.querySelector('gef-select button') as Element)).toContain('Resgatar para a conta');
  });

  describe('cadastro da meta', () => {
    it('não tem conta vinculada nem texto de transferência automática, e o saldo inicial só existe na criação', () => {
      const { fixture, el, page } = render();
      page.startCreate();
      fixture.detectChanges();
      expect(el.textContent).not.toContain('Conta de reserva');
      expect(el.textContent).not.toContain('transferências automáticas');
      expect(el.querySelector('gef-select')).toBeNull();
      expect(el.querySelector('[data-testid="initial-amount-hint"]')?.textContent).toContain('não sai de nenhuma conta');
      page.closeForm();

      page.startEdit(ACTIVE_GOAL);
      fixture.detectChanges();
      expect(el.querySelector('gef-select')).toBeNull();
      expect(el.querySelector('[data-testid="initial-amount-hint"]')).toBeNull();
    });

    it('envia a criação e a edição sem campos de conta vinculada', () => {
      const { page } = render();
      page.startCreate();
      page.goalForm.patchValue({ name: 'Viagem', targetAmount: '5000.00', initialAmount: '500.00' });
      page.saveGoal();
      const created = http.expectOne(`${BASE}/goals`);
      expect(created.request.body).toEqual({ name: 'Viagem', targetAmount: '5000.00', initialAmount: '500.00', icon: 'piggy' });
      created.flush({ ...ACTIVE_GOAL, id: 11 });
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);

      page.startEdit(ACTIVE_GOAL);
      page.saveGoal();
      const patched = http.expectOne(`${BASE}/goals/10`);
      expect(Object.keys(patched.request.body)).not.toContain('linkedAccountId');
      expect(Object.keys(patched.request.body)).not.toContain('clearLinkedAccount');
      patched.flush(ACTIVE_GOAL);
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    });

    it('mostra no campo do prazo o motivo do servidor para prazo no passado', () => {
      const { fixture, el, page } = render();
      page.startCreate();
      fixture.detectChanges();
      page.goalForm.patchValue({ name: 'Viagem', targetAmount: '5000.00' });
      page.saveGoal();
      http.expectOne(`${BASE}/goals`).flush(
        ...problem(422, { errors: [{ field: 'targetDate', message: 'O prazo não pode ser anterior a hoje.' }] }),
      );
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="error-targetDate"]')?.textContent).toContain('anterior a hoje');
    });

    it('mostra uma meta de cópia local antiga, sem os campos novos nem os removidos', () => {
      const fixture = TestBed.createComponent(GoalsPage);
      fixture.detectChanges();
      http.expectOne(`${BASE}/accounts?includeInactive=true`).flush(ACCOUNTS);
      http.expectOne(`${BASE}/categories`).flush([]);
      const legacy = { ...ACTIVE_GOAL, linkedAccountId: 2, linkedAccountName: 'Caixinha CDB', linkedAccountIncludeInBalance: false };
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush({ ...SUMMARY, items: [legacy] });
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('[data-goal-id="10"]')?.textContent).toContain('Reserva de Emergência');
      expect(el.querySelector('[data-goal-id="10"]')?.textContent).not.toContain('Caixinha CDB');
      expect(el.querySelector('[data-testid="outside-balance-badge"]')).toBeNull();
    });
  });

  describe('aporte e resgate com conta', () => {
    it('o formulário não tem data nem a opção de não movimentar conta, e pede a conta de onde sai o aporte', () => {
      const { fixture, el, page } = render();
      page.openContribute(ACTIVE_GOAL);
      fixture.detectChanges();

      expect(el.querySelector('gef-date-field')).toBeNull();
      expect(el.textContent).not.toContain('Não movimentar');
      expect(el.querySelector('[data-testid="contribution-date-note"]')?.textContent).toContain('hoje');
      const select = el.querySelector('.gef-sheet gef-select') as HTMLElement;
      expect(select.textContent).toContain('Aportar da conta');
      expect(el.querySelector('[data-testid="contribution-account-hint"]')?.textContent).toContain('sai da conta escolhida');
    });

    it('lista só contas bancárias ou em dinheiro ativas como opções', () => {
      const { page } = render();
      page.openContribute(ACTIVE_GOAL);
      const options = (page as unknown as { accountOptions: () => { value: string; label: string }[] }).accountOptions();
      expect(options.map((o) => o.value)).toEqual(['1', '2']);
      expect(options[1].label).toBe('Caixinha CDB (Fora do Saldo Geral)');
    });

    it('exige a conta e não envia nada sem ela', () => {
      const { fixture, el, page } = render();
      page.openContribute(ACTIVE_GOAL);
      page.contributionForm.patchValue({ amount: '100.00' });
      page.saveContribution();
      fixture.detectChanges();

      http.expectNone(CONTRIBUTIONS);
      expect(el.querySelector('[data-testid="error-accountId"]')?.textContent).toContain('Escolha a conta');
    });

    it('envia o aporte com a conta, sem data e sem transferência', () => {
      const { page } = render();
      fillContribution(page, '250.00');
      page.contributionForm.patchValue({ note: 'Mensal' });
      page.saveContribution();
      const req = http.expectOne(CONTRIBUTIONS);
      expect(req.request.body).toEqual({ amount: '250.00', accountId: 1, note: 'Mensal' });
      req.flush({});
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    });

    it('sem conta cadastrada, avisa e não deixa registrar', () => {
      const fixture = TestBed.createComponent(GoalsPage);
      fixture.detectChanges();
      http.expectOne(`${BASE}/accounts?includeInactive=true`).flush([{ ...ACCOUNTS[0], active: false }]);
      http.expectOne(`${BASE}/categories`).flush([]);
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
      fixture.detectChanges();
      const page = fixture.componentInstance as unknown as Page;
      page.openContribute(ACTIVE_GOAL);
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('[data-testid="no-accounts"]')?.textContent).toContain('Cadastre uma conta');
      expect((el.querySelector('.gef-sheet button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    });

    it('recusa por saldo insuficiente mostra quanto há e quanto é necessário, no campo da conta', () => {
      const { fixture, el, page } = render();
      fillContribution(page, '400.00');
      page.saveContribution();
      http.expectOne(CONTRIBUTIONS).flush(
        ...problem(409, {
          code: 'INSUFFICIENT_BALANCE',
          detail: 'Saldo insuficiente na conta Conta Principal: há R$ 100,00 e são necessários R$ 400,00.',
          subject: 'ACCOUNT',
          accountId: 1,
          available: '100.00',
          required: '400.00',
        }),
      );
      fixture.detectChanges();

      const text = 'Saldo insuficiente na conta Conta Principal: há R$ 100,00 e são necessários R$ 400,00.';
      expect(el.querySelector('[data-testid="error-accountId"]')?.textContent).toContain(text);
      expect(el.querySelector('form [role="alert"].gef-alert-error')?.textContent).toContain(text);
    });

    it('monta a mensagem de saldo a partir dos números quando o servidor não manda o texto', () => {
      const { fixture, el, page } = render();
      fillContribution(page, '400.00');
      page.saveContribution();
      http.expectOne(CONTRIBUTIONS).flush(
        ...problem(409, { code: 'INSUFFICIENT_BALANCE', subject: 'ACCOUNT', accountId: 1, available: '100.00', required: '400.00' }),
      );
      fixture.detectChanges();

      expect(el.querySelector('form [role="alert"].gef-alert-error')?.textContent).toContain(
        'Saldo insuficiente na conta Conta Principal: há R$ 100,00 e são necessários R$ 400,00.',
      );
    });

    it('a mensagem de contrato antigo pedindo atualização aparece no campo da conta', () => {
      const { fixture, el, page } = render();
      fillContribution(page);
      page.saveContribution();
      http.expectOne(CONTRIBUTIONS).flush(
        ...problem(422, {
          code: 'VALIDATION_ERROR',
          detail: 'Há campos inválidos.',
          errors: [{ field: 'accountId', message: 'Escolha a conta. Se o aplicativo não mostrar essa opção, atualize-o.' }],
        }),
      );
      fixture.detectChanges();

      expect(el.querySelector('[data-testid="error-accountId"]')?.textContent).toContain('atualize-o');
    });

    it('sem conexão, a falha da escrita é avisada e a tela segue aberta com os dados digitados', () => {
      const { fixture, el, page } = render();
      fillContribution(page);
      page.saveContribution();
      http.expectOne(CONTRIBUTIONS).error(new ProgressEvent('error'));
      fixture.detectChanges();

      expect(el.querySelector('form [role="alert"].gef-alert-error')?.textContent).toContain('Sem conexão');
      expect(page.contributeGoal()).not.toBeNull();
    });
  });

  describe('aviso do resgate sobre o valor sem conta', () => {
    const WITH_EXTERNAL: Goal = { ...ACTIVE_GOAL, externalAmount: '500.00' };

    it('avisa quanto nunca saiu de uma conta, que o dinheiro entra na conta escolhida e que dá para excluir o registro', () => {
      const { fixture, el, page } = render();
      page.openContribute(WITH_EXTERNAL);
      page.selectContributionMode('withdraw');
      fixture.detectChanges();

      const notice = el.querySelector('[data-testid="external-notice"]');
      expect(notice?.textContent).toContain('R$ 500,00');
      expect(notice?.textContent).toContain('nunca saiu de uma conta');
      expect(notice?.textContent).toContain('saldo inicial ou uma anotação anterior');
      expect(notice?.textContent).not.toContain('informado na criação');
      expect(notice?.textContent).toContain('entra na conta escolhida');
      expect(notice?.textContent).toContain('exclua o registro');
      expect(notice?.querySelector('gef-icon')).not.toBeNull();
    });

    it('só diz que o valor soma no Saldo Geral quando a conta escolhida entra nele', () => {
      const { fixture, el, page } = render();
      page.openContribute(WITH_EXTERNAL);
      page.selectContributionMode('withdraw');
      fixture.detectChanges();
      const text = () => el.querySelector('[data-testid="external-notice"]')?.textContent ?? '';

      expect(text()).not.toContain('Saldo Geral');

      page.contributionForm.patchValue({ accountId: '1' });
      fixture.detectChanges();
      expect(text()).toContain('passa a somar no Saldo Geral');

      page.contributionForm.patchValue({ accountId: '2' });
      fixture.detectChanges();
      expect(text()).toContain('fora do Saldo Geral');
      expect(text()).not.toContain('passa a somar');
    });

    it('o atalho para o histórico fica desativado enquanto o resgate é gravado', () => {
      const { fixture, el, page } = render();
      page.openContribute(WITH_EXTERNAL);
      page.selectContributionMode('withdraw');
      const shortcut = () => el.querySelector('[data-testid="external-open-history"]') as HTMLButtonElement;
      fixture.detectChanges();
      expect(shortcut().disabled).toBe(false);

      page.savingContribution.set(true);
      fixture.detectChanges();
      expect(shortcut().disabled).toBe(true);
    });

    it('o botão do atalho quebra linha em vez de vazar do aviso', () => {
      const { fixture, el, page } = render();
      page.openContribute(WITH_EXTERNAL);
      page.selectContributionMode('withdraw');
      fixture.detectChanges();

      const classes = (el.querySelector('[data-testid="external-open-history"]') as HTMLButtonElement).classList;
      expect(classes.contains('whitespace-normal')).toBe(true);
      expect(classes.contains('text-center')).toBe(true);
    });

    it('trocar entre aportar e resgatar limpa a conta escolhida', () => {
      const { fixture, page } = render();
      page.openContribute(ACTIVE_GOAL);
      page.contributionForm.patchValue({ accountId: '1' });
      page.selectContributionMode('withdraw');
      fixture.detectChanges();
      expect(page.contributionForm.getRawValue().accountId).toBe('');

      page.contributionForm.patchValue({ accountId: '2' });
      page.selectContributionMode('withdraw');
      expect(page.contributionForm.getRawValue().accountId).toBe('2');

      page.selectContributionMode('deposit');
      expect(page.contributionForm.getRawValue().accountId).toBe('');
    });

    it('não avisa no aporte, com valor zero nem em cópia antiga sem o campo', () => {
      const { fixture, el, page } = render();
      page.openContribute(WITH_EXTERNAL);
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="external-notice"]')).toBeNull();
      page.closeContribute();

      for (const goal of [{ ...ACTIVE_GOAL, externalAmount: '0.00' }, ACTIVE_GOAL]) {
        page.openContribute(goal);
        page.selectContributionMode('withdraw');
        fixture.detectChanges();
        expect(el.querySelector('[data-testid="external-notice"]')).toBeNull();
        page.closeContribute();
      }
    });

    it('o atalho leva ao histórico da meta para excluir o registro', () => {
      const { fixture, el, page } = render();
      page.openContribute(WITH_EXTERNAL);
      page.selectContributionMode('withdraw');
      fixture.detectChanges();

      (el.querySelector('[data-testid="external-open-history"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne(CONTRIBUTIONS).flush([]);
      fixture.detectChanges();

      expect(page.contributeGoal()).toBeNull();
      expect(el.querySelector('.gef-sheet h2')?.textContent).toContain('Histórico: Reserva de Emergência');
    });
  });

  describe('excluir aporte ou resgate no histórico', () => {
    const DEPOSIT: GoalContribution = {
      id: 5,
      goalId: 10,
      amount: '500.00',
      contributionDate: '2026-11-15',
      accountId: 1,
      accountName: 'Conta Principal',
      funding: 'ACCOUNT',
      origin: 'MANUAL',
      createdAt: '2026-11-15T12:00:00Z',
    };
    const WITHDRAWAL: GoalContribution = { ...DEPOSIT, id: 6, amount: '-400.00' };
    const INITIAL: GoalContribution = {
      ...DEPOSIT,
      id: 7,
      accountId: undefined,
      accountName: undefined,
      funding: 'EXTERNAL',
      origin: 'INITIAL',
    };
    const ENTRY = `${CONTRIBUTIONS}/5`;

    function openHistory(goal: Goal, entries: GoalContribution[]) {
      const ctx = render();
      ctx.page.openHistory(goal);
      http.expectOne(CONTRIBUTIONS).flush(entries);
      ctx.fixture.detectChanges();
      return ctx;
    }

    it('cada movimentação tem a ação de excluir com nome acessível e nenhuma de editar', () => {
      const { el } = openHistory(ACTIVE_GOAL, [DEPOSIT, WITHDRAWAL]);

      const remove = el.querySelector('[data-testid="delete-contribution-5"]') as HTMLButtonElement;
      expect(remove.getAttribute('aria-label')).toBe('Excluir aporte de R$ 500,00 em 15/11/2026');
      expect(remove.className).toContain('gef-btn-sm');
      expect(el.querySelector('[data-testid="delete-contribution-6"]')?.getAttribute('aria-label')).toContain('Excluir resgate');
      expect(el.querySelector('[data-testid="goal-history-list"]')?.textContent).not.toContain('Editar');
    });

    it('pede confirmação explicando para onde o dinheiro vai e só então exclui, com chave de idempotência', () => {
      const { fixture, el, page } = openHistory(ACTIVE_GOAL, [DEPOSIT, WITHDRAWAL]);
      const notices = TestBed.inject(NoticeService);

      page.askDeleteEntry(DEPOSIT);
      fixture.detectChanges();
      http.expectNone(ENTRY);
      const dialog = el.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain('Excluir aporte?');
      expect(dialog?.textContent).toContain('R$ 500,00');
      expect(dialog?.textContent).toContain('volta para a conta Conta Principal');

      page.confirmDeleteEntry();
      const req = http.expectOne(ENTRY);
      expect(req.request.method).toBe('DELETE');
      expect(req.request.headers.get('Idempotency-Key')).toBeTruthy();
      req.flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(CONTRIBUTIONS).flush([WITHDRAWAL]);
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
      fixture.detectChanges();

      expect(page.deletingEntry()).toBeNull();
      expect(notices.toasts().at(-1)?.message).toBe('Aporte excluído.');
      expect(el.querySelector('[data-testid="delete-contribution-5"]')).toBeNull();
    });

    it('explica que o resgate sai da conta de destino e que o saldo inicial não mexe em conta', () => {
      const { fixture, el, page } = openHistory(ACTIVE_GOAL, [WITHDRAWAL, INITIAL]);

      page.askDeleteEntry(WITHDRAWAL);
      fixture.detectChanges();
      expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('sai da conta Conta Principal e volta para a meta');
      page.closeDeleteEntry();
      fixture.detectChanges();

      page.askDeleteEntry(INITIAL);
      fixture.detectChanges();
      const text = el.querySelector('[role="alertdialog"]')?.textContent ?? '';
      expect(text).toContain('Excluir saldo inicial?');
      expect(text).toContain('Nenhuma conta muda');
    });

    it('recusa por saldo insuficiente mostra a mensagem do servidor dentro do diálogo e mantém tudo', () => {
      const { fixture, el, page } = openHistory(ACTIVE_GOAL, [DEPOSIT, WITHDRAWAL]);
      page.askDeleteEntry(DEPOSIT);
      page.confirmDeleteEntry();
      http.expectOne(ENTRY).flush(
        ...problem(409, {
          code: 'INSUFFICIENT_BALANCE',
          detail: 'Saldo insuficiente na meta: há R$ 100,00 e são necessários R$ 500,00.',
          subject: 'GOAL',
          available: '100.00',
          required: '500.00',
        }),
      );
      fixture.detectChanges();

      expect(page.deletingEntry()).not.toBeNull();
      expect(el.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('há R$ 100,00 e são necessários R$ 500,00');
    });

    it('reenvia a exclusão com a mesma chave após falha de rede e com chave nova após recusa definitiva', () => {
      const { page } = openHistory(ACTIVE_GOAL, [DEPOSIT]);
      page.askDeleteEntry(DEPOSIT);
      page.confirmDeleteEntry();
      const first = http.expectOne(ENTRY);
      const key = first.request.headers.get('Idempotency-Key');
      first.error(new ProgressEvent('error'));

      page.confirmDeleteEntry();
      const second = http.expectOne(ENTRY);
      expect(second.request.headers.get('Idempotency-Key')).toBe(key);
      second.flush(...problem(409, { code: 'INSUFFICIENT_BALANCE', detail: 'Sem saldo.' }));

      page.confirmDeleteEntry();
      const third = http.expectOne(ENTRY);
      expect(third.request.headers.get('Idempotency-Key')).not.toBe(key);
      third.flush(...problem(404));
      // Movimentação que já não existe: o histórico e o resumo voltam atualizados.
      http.expectOne(CONTRIBUTIONS).flush([]);
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    });

    it('se a movimentação já tinha sido excluída, fecha o diálogo, avisa e atualiza histórico e resumo', () => {
      const { fixture, el, page } = openHistory(ACTIVE_GOAL, [DEPOSIT, WITHDRAWAL]);
      const notices = TestBed.inject(NoticeService);
      page.askDeleteEntry(DEPOSIT);
      fixture.detectChanges();
      page.confirmDeleteEntry();
      http.expectOne(ENTRY).flush(...problem(404));
      http.expectOne(CONTRIBUTIONS).flush([WITHDRAWAL]);
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
      fixture.detectChanges();

      expect(page.deletingEntry()).toBeNull();
      expect(el.querySelector('[role="alertdialog"]')).toBeNull();
      expect(notices.toasts().at(-1)?.message).toBe('Essa movimentação já havia sido excluída.');
      expect(el.querySelector('[data-testid="delete-contribution-5"]')).toBeNull();
    });

    describe('foco depois de excluir', () => {
      function deleteEntry(ctx: ReturnType<typeof openHistory>, entry: GoalContribution, remaining: GoalContribution[]) {
        const { fixture, el, page } = ctx;
        (el.querySelector(`[data-testid="delete-contribution-${entry.id}"]`) as HTMLButtonElement).focus();
        page.askDeleteEntry(entry);
        fixture.detectChanges();
        page.confirmDeleteEntry();
        http.expectOne(`${CONTRIBUTIONS}/${entry.id}`).flush(null, { status: 204, statusText: 'No Content' });
        http.expectOne(CONTRIBUTIONS).flush(remaining);
        http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
        fixture.detectChanges();
        fixture.detectChanges();
      }

      it('vai para o "Excluir" da movimentação seguinte', () => {
        const ctx = openHistory(ACTIVE_GOAL, [DEPOSIT, WITHDRAWAL, INITIAL]);
        deleteEntry(ctx, WITHDRAWAL, [DEPOSIT, INITIAL]);
        expect(document.activeElement).toBe(ctx.el.querySelector('[data-testid="delete-contribution-7"]'));
      });

      it('vai para o "Excluir" da anterior quando era a última da lista', () => {
        const ctx = openHistory(ACTIVE_GOAL, [DEPOSIT, WITHDRAWAL]);
        deleteEntry(ctx, WITHDRAWAL, [DEPOSIT]);
        expect(document.activeElement).toBe(ctx.el.querySelector('[data-testid="delete-contribution-5"]'));
      });

      it('vai para o "Fechar" do painel quando não sobra movimentação', () => {
        const ctx = openHistory(ACTIVE_GOAL, [DEPOSIT]);
        deleteEntry(ctx, DEPOSIT, []);
        const active = document.activeElement as HTMLElement | null;
        expect(active?.getAttribute('aria-label')).toBe('Fechar');
        expect(active?.closest('[role="dialog"]')?.getAttribute('aria-label')).toContain('Histórico');
      });
    });

    it('não deixa a exclusão correr em dobro nem fechar o diálogo com a chamada em andamento', () => {
      const { page } = openHistory(ACTIVE_GOAL, [DEPOSIT]);
      page.askDeleteEntry(DEPOSIT);
      page.confirmDeleteEntry();
      page.confirmDeleteEntry();
      page.closeDeleteEntry();
      expect(page.deletingEntry()).not.toBeNull();
      http.expectOne(ENTRY).flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(CONTRIBUTIONS).flush([]);
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    });

    it('também exclui na meta concluída, sem reativá-la', () => {
      const completed: Goal = { ...ACTIVE_GOAL, status: 'COMPLETED' };
      const { el } = openHistory(completed, [DEPOSIT]);
      expect(el.querySelector('[data-testid="delete-contribution-5"]')).not.toBeNull();
    });
  });

  describe('excluir a meta', () => {
    it('com dinheiro guardado a exclusão é bloqueada com a explicação e nada é enviado', () => {
      const { fixture, el, page } = render();
      page.onMenuAction(ACTIVE_GOAL, 'delete');
      fixture.detectChanges();

      expect(el.querySelector('[data-testid="confirm-blocked"]')?.textContent).toContain('R$ 2.500,00');
      expect(el.querySelector('[data-testid="confirm-blocked"]')?.textContent).toContain('Resgate o valor');
      expect(el.querySelector('[data-testid="confirm-confirm"]')).toBeNull();
    });

    it('meta concluída ou arquivada com dinheiro explica que precisa ser reativada para resgatar', () => {
      const { fixture, el, page } = render();
      page.onMenuAction({ ...ACTIVE_GOAL, status: 'ARCHIVED' }, 'delete');
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="confirm-blocked"]')?.textContent).toContain('reative a meta');
    });

    it('zerada pode ser excluída e o texto diz que os saldos não mudam', () => {
      const { fixture, el, page } = render();
      const empty = { ...ACTIVE_GOAL, currentAmount: '0.00' };
      page.onMenuAction(empty, 'delete');
      fixture.detectChanges();

      expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('saldos das contas, atuais e passados, não mudam');
      page.confirmDelete();
      http.expectOne(`${BASE}/goals/10`).flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(`${BASE}/goals?status=ACTIVE`).flush(SUMMARY);
    });

    it('se o servidor recusar por haver dinheiro (cópia desatualizada), mostra o motivo no diálogo', () => {
      const { fixture, el, page } = render();
      page.onMenuAction({ ...ACTIVE_GOAL, currentAmount: '0.00' }, 'delete');
      page.confirmDelete();
      http.expectOne(`${BASE}/goals/10`).flush(
        ...problem(409, { code: 'GOAL_HAS_BALANCE', currentAmount: '300.00' }),
      );
      fixture.detectChanges();

      expect(page.deletingGoal()).not.toBeNull();
      expect(el.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('R$ 300,00');
      expect(el.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('Resgate');
    });
  });

  describe('aporte automático', () => {
    const TODAY = serverTodayIso();
    const PAST = '2020-01-10';
    const FUTURE = '2099-01-10';
    const AUTO_URL = `${BASE}/goals/10/auto-contribution`;
    const LIST = `${BASE}/goals?status=ACTIVE`;

    const SCHEDULE: GoalAutoContribution = {
      accountId: 1,
      accountName: 'Conta Principal',
      amount: '10.00',
      frequency: 'DAILY',
      startDate: PAST,
      active: true,
      status: 'ACTIVE',
      nextOccurrence: FUTURE,
      version: 3,
    };

    const withAuto = (auto: Partial<GoalAutoContribution> = {}, goal: Partial<Goal> = {}): Goal => ({
      ...ACTIVE_GOAL,
      ...goal,
      autoContribution: { ...SCHEDULE, ...auto },
    });

    const summaryOf = (goal: Goal): GoalsSummary => ({ ...SUMMARY, items: [goal] });

    function open(goal: Goal = ACTIVE_GOAL) {
      const fixture = TestBed.createComponent(GoalsPage);
      fixture.detectChanges();
      http.expectOne(`${BASE}/accounts?includeInactive=true`).flush(ACCOUNTS);
      http.expectOne(`${BASE}/categories`).flush([]);
      http.expectOne(LIST).flush(summaryOf(goal));
      fixture.detectChanges();
      return {
        fixture,
        el: fixture.nativeElement as HTMLElement,
        page: fixture.componentInstance as unknown as Page,
      };
    }

    type SheetInternals = {
      form: {
        patchValue: (v: Record<string, unknown>) => void;
        getRawValue: () => Record<string, unknown>;
        invalid: boolean;
      };
      accountOptions: () => { value: string | number; label: string }[];
    };

    const sheetOf = (fixture: ComponentFixture<GoalsPage>) =>
      fixture.debugElement.query(By.directive(AutoContributionSheet)).componentInstance as unknown as SheetInternals;

    const byId = <T extends HTMLElement = HTMLElement>(el: HTMLElement, id: string) =>
      el.querySelector<T>(`[data-testid="${id}"]`);

    function click(fixture: ComponentFixture<GoalsPage>, id: string): void {
      const button = byId(fixture.nativeElement, id);
      expect(button).not.toBeNull();
      button?.click();
      fixture.detectChanges();
    }

    function submit(fixture: ComponentFixture<GoalsPage>): void {
      click(fixture, 'auto-save');
    }

    const startInput = (el: HTMLElement) => el.querySelector('#auto-start-date') as HTMLInputElement;

    function typeStartDate(fixture: ComponentFixture<GoalsPage>, text: string): void {
      const input = startInput(fixture.nativeElement);
      input.value = text;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
    }

    /** Responde o envio com a meta devolvida e a recarga da lista. */
    function respond(fixture: ComponentFixture<GoalsPage>, goal: Goal): void {
      http.expectOne(AUTO_URL).flush(goal);
      http.expectOne(LIST).flush(summaryOf(goal));
      fixture.detectChanges();
    }

    const lastToast = () => TestBed.inject(NoticeService).toasts().at(-1)?.message ?? '';

    it('sem agenda (inclusive em cópia local antiga) oferece ligar e não mostra o bloco', () => {
      const { el } = open();
      expect(byId(el, 'auto-card-10')).toBeNull();
      const button = byId(el, 'auto-setup-10') as HTMLElement;
      expect(button.textContent).toContain('Ligar automático');
      expect(button.getAttribute('aria-label')).toContain('Ligar automático');
      expect(button.getAttribute('aria-label')).toContain('Reserva de Emergência');
    });

    it('cria com a conta PF ou PJ, sem versão, e informa o próximo aporte', () => {
      const { fixture, el } = open();
      click(fixture, 'auto-setup-10');
      const sheet = sheetOf(fixture);
      expect(sheet.accountOptions().map((o) => o.label)).toEqual([
        'Conta Principal · PF',
        'Caixinha CDB · PF (Fora do Saldo Geral)',
      ]);
      expect(startInput(el).value).toBe(isoToBR(TODAY));

      sheet.form.patchValue({ amount: '10.00', frequency: 'BIWEEKLY', accountId: '1' });
      submit(fixture);

      const req = http.expectOne(AUTO_URL);
      expect(req.request.method).toBe('PUT');
      expect(req.request.body).toEqual({ accountId: 1, amount: '10.00', frequency: 'BIWEEKLY', startDate: TODAY, active: true });
      const saved = withAuto({ frequency: 'BIWEEKLY', startDate: TODAY, nextOccurrence: FUTURE, version: 0 });
      req.flush(saved);
      http.expectOne(LIST).flush(summaryOf(saved));
      fixture.detectChanges();

      expect(lastToast()).toBe(`Aporte automático salvo. Próximo aporte: ${isoToBR(FUTURE)}.`);
      expect(el.querySelector('[role="dialog"][aria-label^="Aporte automático"]')).toBeNull();
      expect(byId(el, 'auto-card-10')?.textContent).toContain('A cada 15 dias');
      expect(byId(el, 'auto-setup-10')).toBeNull();
      // O botão que abriu o formulário saiu da tela: o foco vai para o cartão do automático.
      expect(document.activeElement).toBe(byId(el, 'auto-edit-10'));
    });

    it('não envia sem valor, frequência, data e conta', () => {
      const { fixture, el } = open();
      click(fixture, 'auto-setup-10');
      sheetOf(fixture).form.patchValue({ startDate: '' });
      typeStartDate(fixture, '');
      submit(fixture);
      expect(byId(el, 'auto-error-amount')).not.toBeNull();
      expect(byId(el, 'auto-error-accountId')).not.toBeNull();
      expect(byId(el, 'auto-error-startDate')?.textContent).toContain('Informe a data de início');
      http.expectNone(AUTO_URL);
    });

    it.each([
      [{ date: TODAY, result: 'EXECUTED' as const }, 'O aporte de hoje já foi feito.'],
      [{ date: TODAY, result: 'INSUFFICIENT_BALANCE' as const }, 'Sem saldo hoje: tentaremos de hora em hora até o fim do dia.'],
    ])('depois de salvar não afirma que aportou agora (%j)', (lastRun, expected) => {
      const { fixture } = open(withAuto());
      click(fixture, 'auto-edit-10');
      submit(fixture);
      const nextOccurrence = lastRun.result === 'EXECUTED' ? FUTURE : TODAY;
      respond(fixture, withAuto({ lastRun, nextOccurrence, version: 4 }));
      expect(lastToast()).toBe(`Aporte automático salvo. ${expected}`);
      expect(lastToast()).not.toContain('agora');
    });

    it('edita mantendo o início já passado e envia a versão', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-edit-10');
      expect(startInput(el).value).toBe(isoToBR(PAST));
      expect(sheetOf(fixture).form.invalid).toBe(false);

      sheetOf(fixture).form.patchValue({ amount: '25.00' });
      submit(fixture);
      const req = http.expectOne(AUTO_URL);
      expect(req.request.body).toEqual({ accountId: 1, amount: '25.00', frequency: 'DAILY', startDate: PAST, active: true, version: 3 });
      req.flush(withAuto({ amount: '25.00', version: 4 }));
      http.expectOne(LIST).flush(summaryOf(withAuto({ amount: '25.00', version: 4 })));
    });

    it('recusa na tela um novo início no passado diferente do gravado', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-edit-10');
      typeStartDate(fixture, '11/01/2020');
      submit(fixture);
      expect(byId(el, 'auto-error-startDate')?.textContent).toContain('hoje ou uma data futura');
      http.expectNone(AUTO_URL);

      typeStartDate(fixture, '09/01/2020');
      expect(el.textContent).toContain('Escolha hoje ou uma data futura (ou mantenha 10/01/2020).');
      expect(el.textContent).not.toContain('não pode ser anterior');
      submit(fixture);
      http.expectNone(AUTO_URL);
    });

    it('data inválida, fechar e reabrir não trava o formulário', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-edit-10');
      typeStartDate(fixture, '99/99/9999');
      expect(sheetOf(fixture).form.invalid).toBe(true);
      click(fixture, 'auto-cancel');
      expect(el.querySelector('#auto-start-date')).toBeNull();

      click(fixture, 'auto-edit-10');
      expect(startInput(el).value).toBe(isoToBR(PAST));
      expect(sheetOf(fixture).form.invalid).toBe(false);
      submit(fixture);
      respond(fixture, withAuto({ version: 4 }));
    });

    it('mostra os erros do servidor no campo (início e conta inativa)', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-edit-10');
      submit(fixture);
      http.expectOne(AUTO_URL).flush(
        ...problem(422, { detail: 'Há campos inválidos.', errors: [{ field: 'startDate', message: 'Escolha hoje ou depois.' }] }),
      );
      fixture.detectChanges();
      expect(byId(el, 'auto-error-startDate')?.textContent).toContain('Escolha hoje ou depois.');

      sheetOf(fixture).form.patchValue({ startDate: FUTURE });
      submit(fixture);
      http.expectOne(AUTO_URL).flush(...problem(422, { code: 'ACCOUNT_INACTIVE', detail: 'A conta Conta Principal está inativa.' }));
      flushReload(fixture, summaryOf(withAuto()));
      expect(byId(el, 'auto-error-accountId')?.textContent).toContain('está inativa');
    });

    it('sem conexão mostra que precisa de conexão e mantém o formulário aberto', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-edit-10');
      submit(fixture);
      http.expectOne(AUTO_URL).flush(...problem(503, { code: 'OFFLINE_REQUIRES_CONNECTION' }));
      fixture.detectChanges();
      expect(el.textContent).toContain('Esta ação precisa de conexão');
      expect(el.querySelector('#auto-start-date')).not.toBeNull();
    });

    it('com versão desatualizada fecha, avisa e recarrega', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-edit-10');
      submit(fixture);
      http.expectOne(AUTO_URL).flush(...problem(409, { code: 'STALE_VERSION' }));
      http.expectOne(LIST).flush(summaryOf(withAuto({ version: 9 })));
      fixture.detectChanges();
      expect(el.querySelector('#auto-start-date')).toBeNull();
      expect(el.textContent).toContain('alterada em outro dispositivo');
    });

    it('pausar reenvia os mesmos dados desligados e retomar religa', () => {
      const { fixture, el } = open(withAuto());
      expect(byId(el, 'auto-toggle-10')?.textContent).toContain('Pausar');
      click(fixture, 'auto-toggle-10');

      const pause = http.expectOne(AUTO_URL);
      expect(pause.request.method).toBe('PUT');
      expect(pause.request.body).toEqual({ accountId: 1, amount: '10.00', frequency: 'DAILY', startDate: PAST, active: false, version: 3 });
      const paused = withAuto({ active: false, status: 'PAUSED', nextOccurrence: undefined, version: 4 });
      pause.flush(paused);
      http.expectOne(LIST).flush(summaryOf(paused));
      fixture.detectChanges();
      expect(lastToast()).toBe('Aporte automático pausado.');
      expect(byId(el, 'auto-toggle-10')?.textContent).toContain('Retomar');
      expect(document.activeElement).toBe(byId(el, 'auto-toggle-10'));

      click(fixture, 'auto-toggle-10');
      const resume = http.expectOne(AUTO_URL);
      expect(resume.request.body).toMatchObject({ active: true, version: 4, startDate: PAST });
      resume.flush(withAuto({ version: 5 }));
      http.expectOne(LIST).flush(summaryOf(withAuto({ version: 5 })));
    });

    it('pausar com versão desatualizada recarrega; outra recusa vira mensagem', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-toggle-10');
      http.expectOne(AUTO_URL).flush(...problem(409, { code: 'STALE_VERSION' }));
      http.expectOne(LIST).flush(summaryOf(withAuto()));
      fixture.detectChanges();
      expect(el.textContent).toContain('alterada em outro dispositivo');

      click(fixture, 'auto-toggle-10');
      http.expectOne(AUTO_URL).flush(...problem(503, { code: 'OFFLINE_REQUIRES_CONNECTION' }));
      fixture.detectChanges();
      expect(el.textContent).toContain('Esta ação precisa de conexão');
    });

    it('remover é outra ação: confirma explicando que o resgate fica livre', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-remove-10');
      const dialog = el.querySelector('[role="alertdialog"]') as HTMLElement;
      expect(dialog.textContent).toContain('Remover aporte automático?');
      expect(dialog.textContent).toContain('resgate volta a ser livre');
      http.expectNone(AUTO_URL);

      click(fixture, 'confirm-confirm');
      const req = http.expectOne(AUTO_URL);
      expect(req.request.method).toBe('DELETE');
      req.flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(LIST).flush(summaryOf(ACTIVE_GOAL));
      fixture.detectChanges();

      expect(lastToast()).toBe('Aporte automático removido.');
      expect(el.querySelector('[role="alertdialog"]')).toBeNull();
      expect(byId(el, 'auto-card-10')).toBeNull();
      expect(document.activeElement).toBe(byId(el, 'auto-setup-10'));
    });

    it('404 ao remover é tratado como já removido', () => {
      const { fixture, el } = open(withAuto());
      click(fixture, 'auto-remove-10');
      click(fixture, 'confirm-confirm');
      http.expectOne(AUTO_URL).flush(...problem(404, { code: 'NOT_FOUND' }));
      http.expectOne(LIST).flush(summaryOf(ACTIVE_GOAL));
      fixture.detectChanges();
      expect(lastToast()).toBe('O aporte automático já havia sido removido.');
      expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    });

    it('em meta concluída só permite remover', () => {
      const done = withAuto({ active: false, status: 'PAUSED', nextOccurrence: undefined }, { status: 'COMPLETED' });
      const { fixture, el } = open(done);
      expect(byId(el, 'auto-toggle-10')).toBeNull();
      expect(byId(el, 'auto-edit-10')).toBeNull();
      expect(byId(el, 'auto-setup-10')).toBeNull();
      expect(byId(el, 'auto-card-10')?.textContent).toContain('a meta não está ativa');

      click(fixture, 'auto-remove-10');
      click(fixture, 'confirm-confirm');
      http.expectOne(AUTO_URL).flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(LIST).flush(summaryOf({ ...ACTIVE_GOAL, status: 'COMPLETED' }));
      fixture.detectChanges();
      expect(byId(el, 'auto-setup-10')).toBeNull();
    });

    it.each<[string, Partial<GoalAutoContribution>, string, string]>([
      [
        'sem saldo hoje',
        { nextOccurrence: TODAY, lastRun: { date: TODAY, result: 'INSUFFICIENT_BALANCE' } },
        'no-balance',
        'tentaremos de hora em hora',
      ],
      ['pausado', { active: false, status: 'PAUSED', nextOccurrence: undefined }, 'paused', 'pausado'],
      ['conta inativa', { status: 'ACCOUNT_INACTIVE', nextOccurrence: undefined }, 'account-inactive', 'A conta Conta Principal está inativa'],
      [
        'conta removida',
        { status: 'ACCOUNT_REMOVED', accountId: undefined, accountName: undefined, nextOccurrence: undefined },
        'account-removed',
        'foi removida',
      ],
    ])('avisa com ícone e texto: %s', (_name, auto, kind, text) => {
      const { el } = open(withAuto(auto));
      const notices = el.querySelectorAll('[data-testid="auto-card-10"] [data-notice]');
      expect(notices).toHaveLength(1);
      expect(notices[0].getAttribute('data-notice')).toBe(kind);
      expect(notices[0].textContent).toContain(text);
      expect(notices[0].querySelector('gef-icon')).not.toBeNull();
    });

    it('o dia pulado não é repetido no cartão: o aviso fica no topo da tela, até ser descartado', () => {
      const { el } = open(withAuto({ lastRun: { date: PAST, result: 'INSUFFICIENT_BALANCE' } }));
      expect(el.querySelector('[data-testid="auto-card-10"] [data-notice]')).toBeNull();
      expect(el.querySelector('[data-testid="skipped-notices"]')).toBeNull();
    });

    it('sem pendência não mostra aviso', () => {
      const { el } = open(withAuto({ lastRun: { date: TODAY, result: 'EXECUTED' } }));
      expect(el.querySelector('[data-notice]')).toBeNull();
    });

    it('com a conta removida não oferece pausar nem retomar, e o formulário pede outra conta', () => {
      const gone = open(withAuto({ status: 'ACCOUNT_REMOVED', accountId: undefined, accountName: undefined }));
      expect(byId(gone.el, 'auto-toggle-10')).toBeNull();
      click(gone.fixture, 'auto-edit-10');
      expect(sheetOf(gone.fixture).form.getRawValue()['accountId']).toBe('');
    });

    const ACCOUNTS_URL = `${BASE}/accounts?includeInactive=true`;

    /** Responde a recarga de contas e metas pedida depois de uma recusa por dados de outro aparelho. */
    function flushReload(fixture: ComponentFixture<GoalsPage>, summary: GoalsSummary, accounts: Account[] = ACCOUNTS): void {
      http.expectOne(ACCOUNTS_URL).flush(accounts);
      http.expectOne(`${BASE}/categories`).flush([]);
      http.expectOne(LIST).flush(summary);
      fixture.detectChanges();
    }

    const pageMessage = (el: HTMLElement) => el.textContent ?? '';

    describe('conta do automático indisponível em outro aparelho', () => {
      const trigger = (el: HTMLElement) =>
        el.querySelector<HTMLButtonElement>('form gef-select button[aria-haspopup="dialog"]') as HTMLButtonElement;
      const accountIdOf = (page: Page) => page.contributionForm.getRawValue().accountId;
      const INACTIVE_ACCOUNTS = ACCOUNTS.map((a) => (a.id === 1 ? { ...a, active: false } : a));
      const REMOVED_ACCOUNTS = ACCOUNTS.filter((a) => a.id !== 1);

      it.each<[string, number, Record<string, unknown>, Partial<GoalAutoContribution>, Account[]]>([
        [
          '422 ACCOUNT_INACTIVE',
          422,
          {
            code: 'ACCOUNT_INACTIVE',
            detail: 'A conta selecionada está inativa.',
            errors: [{ field: 'accountId', message: 'A conta selecionada está inativa.' }],
          },
          { status: 'ACCOUNT_INACTIVE', nextOccurrence: undefined },
          INACTIVE_ACCOUNTS,
        ],
        [
          '404 de conta',
          404,
          { code: 'NOT_FOUND', detail: 'Conta não encontrada.' },
          { status: 'ACCOUNT_REMOVED', accountId: undefined, accountName: undefined, nextOccurrence: undefined },
          REMOVED_ACCOUNTS,
        ],
      ])('resgate recusado com %s recarrega e libera o destino', (_name, status, body, auto, accounts) => {
        const { fixture, el, page } = open(withAuto());
        click(fixture, 'contribute-goal-10');
        page.selectContributionMode('withdraw');
        page.contributionForm.patchValue({ amount: '50.00' });
        page.saveContribution();
        http.expectOne(CONTRIBUTIONS).flush(...problem(status, body));
        flushReload(fixture, summaryOf(withAuto(auto)), accounts);

        expect(trigger(el).disabled).toBe(false);
        expect(accountIdOf(page)).toBe('');
        expect(el.querySelector('form .gef-alert-error')?.textContent).toContain(body['detail'] as string);

        page.contributionForm.patchValue({ accountId: '2' });
        page.saveContribution();
        const req = http.expectOne(CONTRIBUTIONS);
        expect(req.request.body).toEqual({ amount: '-50.00', accountId: 2 });
        req.flush({});
        http.expectOne(LIST).flush(summaryOf(withAuto(auto)));
      });

      it('conta do automático trocada em outro aparelho: o resgate recarrega e trava na nova', () => {
        const { fixture, el, page } = open(withAuto());
        click(fixture, 'contribute-goal-10');
        page.selectContributionMode('withdraw');
        page.contributionForm.patchValue({ amount: '50.00' });
        page.saveContribution();
        const reason = 'Esta meta tem aporte automático: o resgate vai para a conta Reserva.';
        http.expectOne(CONTRIBUTIONS).flush(
          ...problem(422, { detail: 'Há campos inválidos.', errors: [{ field: 'accountId', message: reason }] }),
        );
        const swapped = withAuto({ accountId: 2, accountName: 'Reserva', version: 4 });
        flushReload(fixture, summaryOf(swapped));

        expect(accountIdOf(page)).toBe('2');
        expect(trigger(el).disabled).toBe(true);
        expect(el.querySelector('form .gef-alert-error')?.textContent).toContain(reason);

        page.saveContribution();
        const req = http.expectOne(CONTRIBUTIONS);
        expect(req.request.body).toEqual({ amount: '-50.00', accountId: 2 });
        req.flush({});
        http.expectOne(LIST).flush(summaryOf(swapped));
      });

      it('aporte recusado tira a conta indisponível da escolha', () => {
        const { fixture, page } = open();
        click(fixture, 'contribute-goal-10');
        page.contributionForm.patchValue({ amount: '50.00', accountId: '1' });
        page.saveContribution();
        http.expectOne(CONTRIBUTIONS).flush(...problem(422, { code: 'ACCOUNT_INACTIVE', detail: 'Inativa.' }));
        flushReload(fixture, SUMMARY, INACTIVE_ACCOUNTS);
        expect(accountIdOf(page)).toBe('');
      });

      it('meta excluída em outro aparelho fecha o formulário e avisa', () => {
        const { fixture, el, page } = open();
        click(fixture, 'contribute-goal-10');
        page.contributionForm.patchValue({ amount: '50.00', accountId: '1' });
        page.saveContribution();
        http.expectOne(CONTRIBUTIONS).flush(...problem(404, { code: 'NOT_FOUND', detail: 'Meta não encontrada.' }));
        flushReload(fixture, { ...SUMMARY, items: [] });
        expect(el.querySelector('[role="dialog"][aria-label^="Movimentar"]')).toBeNull();
        expect(pageMessage(el)).toContain('Meta não encontrada. Recarregamos a lista.');
      });

      it('fechar antes da recarga chegar não reabre o formulário', () => {
        const { fixture, el, page } = open();
        click(fixture, 'contribute-goal-10');
        page.contributionForm.patchValue({ amount: '50.00', accountId: '1' });
        page.saveContribution();
        http.expectOne(CONTRIBUTIONS).flush(...problem(422, { code: 'ACCOUNT_INACTIVE', detail: 'Inativa.' }));
        page.closeContribute();
        flushReload(fixture, SUMMARY);
        expect(el.querySelector('[role="dialog"][aria-label^="Movimentar"]')).toBeNull();
      });

      it('retomar recusado com ACCOUNT_INACTIVE recarrega e o cartão deixa de oferecer a ação', () => {
        const paused = withAuto({ active: false, status: 'PAUSED', nextOccurrence: undefined });
        const { fixture, el } = open(paused);
        click(fixture, 'auto-toggle-10');
        http.expectOne(AUTO_URL).flush(...problem(422, { code: 'ACCOUNT_INACTIVE', detail: 'A conta selecionada está inativa.' }));
        const inactive = withAuto({ active: false, status: 'ACCOUNT_INACTIVE', nextOccurrence: undefined });
        flushReload(fixture, summaryOf(inactive), INACTIVE_ACCOUNTS);

        expect(el.querySelector('[data-notice="account-inactive"]')).not.toBeNull();
        expect(byId(el, 'auto-toggle-10')).toBeNull();
        expect(pageMessage(el)).toContain('A conta selecionada está inativa.');
      });
    });

    describe('meta ou conta não encontrada ao salvar', () => {
      const GONE = { code: 'NOT_FOUND', detail: 'Meta não encontrada.' };
      const EMPTY: GoalsSummary = { ...SUMMARY, items: [] };

      it('salvar o automático fecha o formulário, recarrega e avisa', () => {
        const { fixture, el } = open(withAuto());
        click(fixture, 'auto-edit-10');
        submit(fixture);
        http.expectOne(AUTO_URL).flush(...problem(404, GONE));
        flushReload(fixture, EMPTY);
        expect(el.querySelector('#auto-start-date')).toBeNull();
        expect(byId(el, 'auto-card-10')).toBeNull();
        expect(pageMessage(el)).toContain('Meta não encontrada. Recarregamos a lista.');
      });

      it('pausar recarrega e avisa', () => {
        const { fixture, el } = open(withAuto());
        click(fixture, 'auto-toggle-10');
        http.expectOne(AUTO_URL).flush(...problem(404, GONE));
        flushReload(fixture, EMPTY);
        expect(byId(el, 'auto-card-10')).toBeNull();
        expect(pageMessage(el)).toContain('Meta não encontrada. Recarregamos a lista.');
      });

      it('salvar a edição da meta fecha o formulário, recarrega e avisa', () => {
        const { fixture, el, page } = open();
        page.startEdit(ACTIVE_GOAL);
        page.saveGoal();
        http.expectOne(`${BASE}/goals/10`).flush(...problem(404, GONE));
        flushReload(fixture, EMPTY);
        expect(page.formOpen()).toBe(false);
        expect(pageMessage(el)).toContain('Meta não encontrada. Recarregamos a lista.');
      });

      it('mudar o status da meta recarrega e avisa', () => {
        const { fixture, el, page } = open();
        page.onMenuAction(ACTIVE_GOAL, 'archive');
        http.expectOne(`${BASE}/goals/10`).flush(...problem(404, GONE));
        flushReload(fixture, EMPTY);
        expect(pageMessage(el)).toContain('Meta não encontrada. Recarregamos a lista.');
      });
    });

    it('durante um pausar, os botões dos automáticos das outras metas ficam desabilitados', () => {
      const other = withAuto({}, { id: 11, name: 'Viagem' });
      const fixture = TestBed.createComponent(GoalsPage);
      fixture.detectChanges();
      http.expectOne(ACCOUNTS_URL).flush(ACCOUNTS);
      http.expectOne(`${BASE}/categories`).flush([]);
      const both: GoalsSummary = { ...SUMMARY, activeCount: 2, items: [withAuto(), other] };
      http.expectOne(LIST).flush(both);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const buttons = ['auto-toggle-11', 'auto-edit-11', 'auto-remove-11'];
      const disabled = () => buttons.map((id) => byId<HTMLButtonElement>(el, id)?.disabled);

      click(fixture, 'auto-toggle-10');
      expect(disabled()).toEqual([true, true, true]);

      http.expectOne(AUTO_URL).flush(withAuto({ active: false, status: 'PAUSED', version: 4 }));
      http.expectOne(LIST).flush(both);
      fixture.detectChanges();
      expect(disabled()).toEqual([false, false, false]);
    });

    it('o formulário só oferece contas ativas, bancárias ou em dinheiro', () => {
      const [base] = ACCOUNTS;
      const fixture = TestBed.createComponent(GoalsPage);
      fixture.detectChanges();
      http.expectOne(ACCOUNTS_URL).flush([
        { ...base, id: 1, name: 'Conta PF', holderType: 'PF' },
        { ...base, id: 2, name: 'Conta PJ', holderType: 'PJ' },
        { ...base, id: 3, name: 'Conta Encerrada', active: false },
        { ...base, id: 4, name: 'Cartão', type: 'CREDIT_CARD' },
        { ...base, id: 5, name: 'Crediário', type: 'STORE_CREDIT' },
        { ...base, id: 6, name: 'Carteira', type: 'CASH' },
      ]);
      http.expectOne(`${BASE}/categories`).flush([]);
      http.expectOne(LIST).flush(SUMMARY);
      fixture.detectChanges();

      click(fixture, 'auto-setup-10');
      expect(sheetOf(fixture).accountOptions().map((o) => o.label)).toEqual([
        'Conta PF · PF',
        'Conta PJ · PJ',
        'Carteira · PF',
      ]);
    });

    describe('conta do automático inativa', () => {
      const INACTIVE = ACCOUNTS.map((a) => (a.id === 1 ? { ...a, active: false } : a));
      const stopped = () => withAuto({ status: 'ACCOUNT_INACTIVE', nextOccurrence: undefined });
      const pausedInactive = () =>
        withAuto({ active: false, status: 'ACCOUNT_INACTIVE', nextOccurrence: undefined, version: 4 });

      function openWith(goal: Goal, accounts: Account[] = INACTIVE) {
        const fixture = TestBed.createComponent(GoalsPage);
        fixture.detectChanges();
        http.expectOne(ACCOUNTS_URL).flush(accounts);
        http.expectOne(`${BASE}/categories`).flush([]);
        http.expectOne(LIST).flush(summaryOf(goal));
        fixture.detectChanges();
        return { fixture, el: fixture.nativeElement as HTMLElement };
      }

      const card = (el: HTMLElement) => byId(el, 'auto-card-10')?.textContent ?? '';
      const accountTrigger = (el: HTMLElement) =>
        el.querySelectorAll('form gef-select button[aria-haspopup="dialog"]')[1];

      function setActive(fixture: ComponentFixture<GoalsPage>, active: boolean): void {
        sheetOf(fixture).form.patchValue({ active });
        fixture.detectChanges();
      }

      it('ligado oferece Pausar, que reenvia a mesma conta e os mesmos dados', () => {
        const { fixture, el } = openWith(stopped());
        expect(card(el)).toContain('Aporte automático parado');
        expect(card(el)).toContain('volta sozinho');
        const toggle = byId(el, 'auto-toggle-10') as HTMLElement;
        expect(toggle.textContent).toContain('Pausar');
        expect(toggle.getAttribute('aria-label')).toContain('Pausar aporte automático');

        click(fixture, 'auto-toggle-10');
        const req = http.expectOne(AUTO_URL);
        expect(req.request.method).toBe('PUT');
        expect(req.request.body).toEqual({
          accountId: 1, amount: '10.00', frequency: 'DAILY', startDate: PAST, active: false, version: 3,
        });
        req.flush(pausedInactive());
        http.expectOne(LIST).flush(summaryOf(pausedInactive()));
        fixture.detectChanges();

        expect(lastToast()).toBe('Aporte automático pausado.');
        expect(byId(el, 'auto-toggle-10')).toBeNull();
        expect(document.activeElement).toBe(byId(el, 'auto-edit-10'));
      });

      it('pausado diz que está pausado e com a conta inativa, sem oferecer Retomar', () => {
        const { el } = openWith(pausedInactive());
        expect(card(el)).toContain('Aporte automático pausado');
        expect(card(el)).toContain('A conta Conta Principal está inativa');
        expect(card(el)).toContain('não religa');
        expect(byId(el, 'auto-toggle-10')).toBeNull();
        expect(byId(el, 'auto-edit-10')).not.toBeNull();
        expect(byId(el, 'auto-remove-10')).not.toBeNull();
      });

      it('Editar ligado mostra a conta como inativa e não envia até desligar', () => {
        const { fixture, el } = openWith(stopped());
        click(fixture, 'auto-edit-10');
        expect(sheetOf(fixture).form.getRawValue()['accountId']).toBe('1');
        expect(accountTrigger(el).textContent).toContain('(inativa)');
        expect(byId(el, 'auto-error-accountId')?.textContent).toContain('está inativa');
        submit(fixture);
        http.expectNone(AUTO_URL);

        setActive(fixture, false);
        expect(byId(el, 'auto-error-accountId')).toBeNull();
        submit(fixture);
        const req = http.expectOne(AUTO_URL);
        expect(req.request.body).toMatchObject({ accountId: 1, active: false, version: 3 });
        req.flush(pausedInactive());
        http.expectOne(LIST).flush(summaryOf(pausedInactive()));
      });

      it('Editar desligado salva direto, e religar volta a exigir conta ativa', () => {
        const { fixture, el } = openWith(pausedInactive());
        click(fixture, 'auto-edit-10');
        expect(byId(el, 'auto-error-accountId')).toBeNull();

        setActive(fixture, true);
        submit(fixture);
        http.expectNone(AUTO_URL);
        expect(byId(el, 'auto-error-accountId')?.textContent).toContain('está inativa');

        sheetOf(fixture).form.patchValue({ accountId: '2' });
        fixture.detectChanges();
        expect(byId(el, 'auto-error-accountId')).toBeNull();

        sheetOf(fixture).form.patchValue({ accountId: '1', active: false });
        submit(fixture);
        const req = http.expectOne(AUTO_URL);
        expect(req.request.body).toMatchObject({ accountId: 1, active: false, version: 4 });
        req.flush(pausedInactive());
        http.expectOne(LIST).flush(summaryOf(pausedInactive()));
      });

      it('sem nenhuma outra conta ativa ainda dá para salvar desligado', () => {
        const { fixture, el } = openWith(stopped(), [INACTIVE[0]]);
        click(fixture, 'auto-edit-10');
        expect(byId(el, 'auto-no-accounts')).not.toBeNull();
        expect(byId<HTMLButtonElement>(el, 'auto-save')?.disabled).toBe(false);
        setActive(fixture, false);
        submit(fixture);
        http.expectOne(AUTO_URL).flush(pausedInactive());
        http.expectOne(LIST).flush(summaryOf(pausedInactive()));
      });

      it.each([409, 422])(
        'salvar recusado com %s ACCOUNT_INACTIVE recarrega as contas e permite salvar desligado',
        (status) => {
          const { fixture, el } = openWith(withAuto(), ACCOUNTS);
          click(fixture, 'auto-edit-10');
          submit(fixture);
          http.expectOne(AUTO_URL).flush(
            ...problem(status, { code: 'ACCOUNT_INACTIVE', detail: 'A conta selecionada está inativa.' }),
          );
          flushReload(fixture, summaryOf(stopped()), INACTIVE);

          expect(accountTrigger(el).textContent).toContain('(inativa)');
          expect(byId(el, 'auto-error-accountId')?.textContent).toContain('está inativa');
          submit(fixture);
          http.expectNone(AUTO_URL);

          setActive(fixture, false);
          expect(el.querySelector('form .gef-alert-error')).toBeNull();
          submit(fixture);
          const req = http.expectOne(AUTO_URL);
          expect(req.request.body).toMatchObject({ accountId: 1, active: false, version: 3 });
          req.flush(pausedInactive());
          http.expectOne(LIST).flush(summaryOf(pausedInactive()));
        },
      );

      it('conta recém-escolhida que ficou inativa sai da escolha depois da recarga', () => {
        const { fixture, el } = openWith(ACTIVE_GOAL, ACCOUNTS);
        click(fixture, 'auto-setup-10');
        sheetOf(fixture).form.patchValue({ amount: '10.00', accountId: '1' });
        fixture.detectChanges();
        submit(fixture);
        http.expectOne(AUTO_URL).flush(
          ...problem(422, { code: 'ACCOUNT_INACTIVE', detail: 'A conta selecionada está inativa.' }),
        );
        flushReload(fixture, SUMMARY, INACTIVE);

        expect(sheetOf(fixture).form.getRawValue()['accountId']).toBe('');
        expect(sheetOf(fixture).accountOptions().map((o) => o.value)).not.toContain('1');
        expect(byId(el, 'auto-error-accountId')?.textContent).toContain('está inativa');
      });
    });

    it('conta gravada fora da lista local aparece pelo nome no formulário e é mantida ao salvar', () => {
      const goal = withAuto({ accountId: 7, accountName: 'Conta Nova' });
      const { fixture, el } = open(goal);
      click(fixture, 'auto-edit-10');
      const triggers = el.querySelectorAll('form gef-select button[aria-haspopup="dialog"]');
      expect(triggers[1].textContent).toContain('Conta Nova');

      submit(fixture);
      const req = http.expectOne(AUTO_URL);
      expect(req.request.body).toMatchObject({ accountId: 7 });
      req.flush(goal);
      http.expectOne(LIST).flush(summaryOf(goal));
    });

    describe('erros do formulário', () => {
      const errorRole = (el: HTMLElement, id: string) => byId(el, id)?.getAttribute('role');
      const selects = (el: HTMLElement) =>
        el.querySelectorAll<HTMLButtonElement>('form gef-select button[aria-haspopup="dialog"]');

      it('anuncia os erros de frequência, início e conta e marca a data como inválida', () => {
        const { fixture, el } = open();
        click(fixture, 'auto-setup-10');
        sheetOf(fixture).form.patchValue({ amount: '10.00', startDate: '' });
        submit(fixture);

        for (const id of ['auto-error-startDate', 'auto-error-accountId']) {
          expect(errorRole(el, id)).toBe('alert');
        }
        expect(startInput(el).getAttribute('aria-invalid')).toBe('true');

        // A frequência não fica vazia na tela: o erro dela só vem do servidor.
        sheetOf(fixture).form.patchValue({ startDate: TODAY, accountId: '1' });
        submit(fixture);
        http.expectOne(AUTO_URL).flush(...problem(422, { errors: [{ field: 'frequency', message: 'Frequência inválida.' }] }));
        fixture.detectChanges();
        expect(errorRole(el, 'auto-error-frequency')).toBe('alert');
        expect(document.activeElement).toBe(selects(el)[0]);
      });

      it.each<[string, Record<string, unknown>, (el: HTMLElement) => Element | null]>([
        ['valor', { amount: '' }, (el) => el.querySelector('form gef-money-input input')],
        ['início', { startDate: '' }, (el) => startInput(el)],
        ['conta', { accountId: '' }, (el) => selects(el)[1]],
      ])('leva o foco ao primeiro campo inválido: %s', (_name, invalid, target) => {
        const { fixture, el } = open();
        click(fixture, 'auto-setup-10');
        sheetOf(fixture).form.patchValue({ amount: '10.00', accountId: '1', ...invalid });
        submit(fixture);
        http.expectNone(AUTO_URL);
        expect(document.activeElement).toBe(target(el));
      });

      it('leva o foco ao campo recusado pelo servidor', () => {
        const { fixture, el } = open(withAuto());
        click(fixture, 'auto-edit-10');
        submit(fixture);
        http.expectOne(AUTO_URL).flush(...problem(422, { errors: [{ field: 'startDate', message: 'Escolha hoje ou depois.' }] }));
        fixture.detectChanges();
        expect(document.activeElement).toBe(startInput(el));
        expect(startInput(el).getAttribute('aria-invalid')).toBe('true');
      });

      it('a data fora do período também é anunciada', () => {
        const { fixture, el } = open();
        click(fixture, 'auto-setup-10');
        typeStartDate(fixture, '09/01/2020');
        const error = el.querySelector('gef-date-field .gef-field-error');
        expect(error?.getAttribute('role')).toBe('alert');
        expect(error?.textContent).toContain('Escolha hoje ou uma data futura.');
      });
    });

    describe('o "hoje" é o do servidor (America/Sao_Paulo)', () => {
      // 16/12 01:30 em UTC ainda é 15/12 22:30 em São Paulo.
      beforeEach(() => jest.useFakeTimers({ advanceTimers: true, now: new Date('2026-12-16T01:30:00Z') }));
      afterEach(() => jest.useRealTimers());

      it('no cartão, no início sugerido e no calendário', () => {
        const day = '2026-12-15';
        const { fixture, el } = open(
          withAuto({ nextOccurrence: day, lastRun: { date: day, result: 'INSUFFICIENT_BALANCE' } }),
        );
        expect(byId(el, 'auto-card-10')?.textContent).toContain('Próximo aporte: hoje');
        expect(el.querySelector('[data-notice="no-balance"]')).not.toBeNull();

        click(fixture, 'auto-edit-10');
        sheetOf(fixture).form.patchValue({ startDate: day });
        fixture.detectChanges();
        expect(sheetOf(fixture).form.invalid).toBe(false);
        (el.querySelector('button[aria-label="Abrir calendário"]') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(el.querySelector('[aria-current="date"]')?.getAttribute('data-day')).toBe(day);
      });

      it('o formulário novo começa em hoje de São Paulo', () => {
        const { fixture, el } = open();
        click(fixture, 'auto-setup-10');
        expect(startInput(el).value).toBe('15/12/2026');
      });
    });

    describe('destino do resgate', () => {
      const accountIdOf = (page: Page) => page.contributionForm.getRawValue().accountId;
      const trigger = (el: HTMLElement) =>
        [...el.querySelectorAll<HTMLButtonElement>('form gef-select button[aria-haspopup="dialog"]')][0];

      function withdraw(goal: Goal) {
        const view = open(goal);
        click(view.fixture, 'contribute-goal-10');
        view.page.selectContributionMode('withdraw');
        view.fixture.detectChanges();
        return view;
      }

      it.each<[string, Partial<GoalAutoContribution>]>([
        ['ativo', {}],
        ['pausado', { active: false, status: 'PAUSED', nextOccurrence: undefined }],
      ])('com o automático %s fica preso à conta dele, com o motivo em texto', (_name, auto) => {
        const { fixture, el, page } = withdraw(withAuto(auto));
        expect(accountIdOf(page)).toBe('1');
        expect(trigger(el).disabled).toBe(true);
        expect(trigger(el).textContent).toContain('Conta Principal');
        const hint = el.querySelector(`#${trigger(el).getAttribute('aria-describedby')}`);
        expect(hint?.textContent).toContain('Destino fixo');

        page.saveContribution();
        fixture.detectChanges();
        expect(byId(el, 'error-accountId')).toBeNull();
        http.expectNone(CONTRIBUTIONS);

        page.contributionForm.patchValue({ amount: '50.00' });
        page.saveContribution();
        const req = http.expectOne(CONTRIBUTIONS);
        expect(req.request.body).toEqual({ amount: '-50.00', accountId: 1 });
        req.flush({});
        http.expectOne(LIST).flush(summaryOf(withAuto(auto)));
      });

      it('voltar para aporte libera a escolha, e reabrir começa liberado', () => {
        const { fixture, el, page } = withdraw(withAuto());
        page.selectContributionMode('deposit');
        fixture.detectChanges();
        expect(trigger(el).disabled).toBe(false);
        expect(accountIdOf(page)).toBe('');

        page.selectContributionMode('withdraw');
        page.closeContribute();
        fixture.detectChanges();
        click(fixture, 'contribute-goal-10');
        expect(trigger(el).disabled).toBe(false);
        expect(accountIdOf(page)).toBe('');
      });

      it('conta fora da lista local aparece pelo nome gravado na agenda', () => {
        const { el, page } = withdraw(withAuto({ accountId: 7, accountName: 'Conta Nova' }));
        expect(accountIdOf(page)).toBe('7');
        expect(trigger(el).textContent).toContain('Conta Nova');
      });

      it.each<[string, Partial<GoalAutoContribution>]>([
        ['inativa', { status: 'ACCOUNT_INACTIVE' }],
        ['removida', { status: 'ACCOUNT_REMOVED', accountId: undefined }],
      ])('com a conta do automático %s o destino é livre', (_name, auto) => {
        const { el, page } = withdraw(withAuto(auto));
        expect(trigger(el).disabled).toBe(false);
        expect(accountIdOf(page)).toBe('');
      });
    });
  });

  describe('aviso de aporte automático pulado por falta de saldo', () => {
    const YEAR = serverTodayIso().slice(0, 4);
    const LAST = `${YEAR}-01-05`;
    const SKIPPED = { goalId: 10, goalName: 'Reserva de Emergência', count: 1, lastDate: LAST };
    const OTHER = { goalId: 11, goalName: 'Viagem', count: 3, lastDate: `${YEAR}-01-04` };
    const LIST = `${BASE}/goals?status=ACTIVE`;
    const DISMISS = `${BASE}/goals/10/skipped-contributions/dismiss`;
    const ACCOUNTS_URL = `${BASE}/accounts?includeInactive=true`;

    function open(skippedContributions: GoalsSummary['skippedContributions']) {
      const fixture = TestBed.createComponent(GoalsPage);
      fixture.detectChanges();
      http.expectOne(ACCOUNTS_URL).flush(ACCOUNTS);
      http.expectOne(`${BASE}/categories`).flush([]);
      http.expectOne(LIST).flush({ ...SUMMARY, skippedContributions });
      fixture.detectChanges();
      return { fixture, el: fixture.nativeElement as HTMLElement };
    }

    const notices = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-testid^="skipped-notice-"]')];
    const button = (el: HTMLElement, goalId: number) =>
      el.querySelector<HTMLButtonElement>(`[data-testid="skipped-dismiss-${goalId}"]`) as HTMLButtonElement;

    function dismiss(fixture: ComponentFixture<GoalsPage>, goalId = 10): void {
      button(fixture.nativeElement, goalId).click();
      fixture.detectChanges();
    }

    it('mostra um aviso por meta no topo, com ícone, texto e botão que diz de qual meta é', () => {
      const { el } = open([SKIPPED, OTHER]);
      const [first, second] = notices(el);
      expect(notices(el)).toHaveLength(2);
      expect(first.textContent).toContain('Aporte automático de Reserva de Emergência não aconteceu por falta de saldo em 05/01');
      expect(second.textContent).toContain('Viagem');
      expect(second.textContent).toContain('3 aportes pulados por falta de saldo, o mais recente em 04/01');
      expect(first.querySelector('gef-icon')).not.toBeNull();
      expect(first.classList).toContain('gef-alert-warning');
      expect(button(el, 10).textContent?.trim()).toBe('Descartar');
      expect(button(el, 10).getAttribute('aria-label')).toBe('Descartar aviso de aporte pulado da meta Reserva de Emergência');
      // Antes das abas de situação.
      const tabs = el.querySelector('[aria-label="Filtrar metas por situação"]') as HTMLElement;
      expect(first.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('com falha de ano anterior a data leva o ano', () => {
      const { el } = open([{ ...SKIPPED, lastDate: '2020-12-30' }]);
      expect(notices(el)[0].textContent).toContain('em 30/12/2020');
    });

    it('sem o campo (cópia offline antiga) ou vazio não há bloco', () => {
      const { el } = open(undefined);
      expect(el.querySelector('[data-testid="skipped-notices"]')).toBeNull();
    });

    it('continua visível em outra aba, inclusive enquanto ela carrega', () => {
      const { fixture, el } = open([SKIPPED]);
      (el.querySelector('[data-testid="goals-tab-archived"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(notices(el)).toHaveLength(1);
      http.expectOne(`${BASE}/goals?status=ARCHIVED`).flush({ ...SUMMARY, items: [], skippedContributions: [SKIPPED] });
      fixture.detectChanges();
      expect(notices(el)).toHaveLength(1);
    });

    it('descartar envia a data vista, fica ocupado, tira o aviso, confirma e recarrega', async () => {
      const { fixture, el } = open([SKIPPED, OTHER]);
      dismiss(fixture);

      expect(button(el, 10).disabled).toBe(true);
      expect(button(el, 11).disabled).toBe(true);
      expect(button(el, 10).textContent?.trim()).toBe('Descartando…');
      expect(button(el, 10).getAttribute('aria-busy')).toBe('true');

      const req = http.expectOne(DISMISS);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ through: LAST });
      req.flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(LIST).flush({ ...SUMMARY, skippedContributions: [OTHER] });
      fixture.detectChanges();
      await fixture.whenStable();

      expect(notices(el)).toHaveLength(1);
      expect(TestBed.inject(NoticeService).toasts().map((t) => t.message)).toContain('Aviso descartado.');
      expect(document.activeElement).toBe(button(el, 11));
    });

    it('descartado o último aviso, o foco vai para a aba atual', async () => {
      const { fixture, el } = open([SKIPPED]);
      dismiss(fixture);
      http.expectOne(DISMISS).flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(LIST).flush({ ...SUMMARY, skippedContributions: [] });
      fixture.detectChanges();
      await fixture.whenStable();

      expect(el.querySelector('[data-testid="skipped-notices"]')).toBeNull();
      expect(document.activeElement).toBe(el.querySelector('[data-testid="goals-tab-active"]'));
    });

    it('recusado (sem conexão), o aviso fica, com o motivo em texto e o foco de volta no botão', async () => {
      const { fixture, el } = open([SKIPPED]);
      dismiss(fixture);
      http.expectOne(DISMISS).flush(
        { code: 'OFFLINE_REQUIRES_CONNECTION', detail: 'Esta ação precisa de conexão com a internet.' },
        { status: 503, statusText: 'Offline' },
      );
      fixture.detectChanges();
      await fixture.whenStable();

      expect(notices(el)).toHaveLength(1);
      expect(notices(el)[0].querySelector('[role="alert"]')?.textContent).toContain('precisa de conexão');
      expect(button(el, 10).disabled).toBe(false);
      expect(document.activeElement).toBe(button(el, 10));

      // Nova tentativa limpa o erro anterior.
      dismiss(fixture);
      expect(el.querySelector('[data-testid="skipped-notices"] [role="alert"]')).toBeNull();
      http.expectOne(DISMISS).flush(null, { status: 204, statusText: 'No Content' });
      http.expectOne(LIST).flush({ ...SUMMARY, skippedContributions: [] });
    });

    it('recarga com erro mantém os avisos', () => {
      const { fixture, el } = open([SKIPPED]);
      TestBed.inject(NoticeService).dataChanged();
      fixture.detectChanges();
      http.expectOne(LIST).flush({}, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(el.querySelector('gef-error')).not.toBeNull();
      expect(notices(el)).toHaveLength(1);
    });

    it('404 no descarte manda o foco para a aba atual', async () => {
      const { fixture, el } = open([SKIPPED]);
      button(el, 10).focus();
      dismiss(fixture);
      http.expectOne(DISMISS).flush({ detail: 'Meta não encontrada.' }, { status: 404, statusText: 'Not Found' });
      http.expectOne(ACCOUNTS_URL).flush(ACCOUNTS);
      http.expectOne(`${BASE}/categories`).flush([]);
      http.expectOne(LIST).flush({ ...SUMMARY, items: [], skippedContributions: [] });
      fixture.detectChanges();
      await fixture.whenStable();

      expect(document.activeElement).toBe(el.querySelector('[data-testid="goals-tab-active"]'));
    });

    it('meta que não existe mais (404) recarrega contas e metas', () => {
      const { fixture, el } = open([SKIPPED]);
      dismiss(fixture);
      http.expectOne(DISMISS).flush({ detail: 'Meta não encontrada.' }, { status: 404, statusText: 'Not Found' });
      http.expectOne(ACCOUNTS_URL).flush(ACCOUNTS);
      http.expectOne(`${BASE}/categories`).flush([]);
      http.expectOne(LIST).flush({ ...SUMMARY, items: [], skippedContributions: [] });
      fixture.detectChanges();

      expect(el.textContent).toContain('Recarregamos a lista.');
      expect(notices(el)).toHaveLength(0);
    });
  });
});
