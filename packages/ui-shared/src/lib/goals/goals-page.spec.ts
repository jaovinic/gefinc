import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Account, Goal, GoalContribution, GoalsSummary } from '@gefinc/core-models';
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
});
