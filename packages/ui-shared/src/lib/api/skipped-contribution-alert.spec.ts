import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { API, configureHttpTesting } from '../../testing/testbed';
import { APP_PATHS } from '../layout/app-paths';
import { SCREEN_COVERED } from './api.tokens';
import { NoticeService } from './notice.service';
import { SessionService } from './session.service';
import { SkippedContributionAlert } from './skipped-contribution-alert';

const LIST = `${API}/goals?status=ACTIVE`;
const summary = (skippedContributions?: object[]) => ({
  activeCount: 1,
  totalTarget: '100.00',
  totalSaved: '10.00',
  totalRemaining: '90.00',
  overallProgressPercent: 10,
  items: [],
  skippedContributions,
});
const PENDING = summary([{ goalId: 10, goalName: 'Reserva', count: 2, lastDate: '2026-12-01' }]);

describe('SkippedContributionAlert', () => {
  function setup(providers: object[] = []) {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...providers] });
    const ctx = configureHttpTesting();
    const alert = TestBed.inject(SkippedContributionAlert);
    const notices = TestBed.inject(NoticeService);
    const check = () => alert.check().subscribe();
    return { ...ctx, alert, notices, check };
  }

  it('com aviso pendente mostra um toast sem valores, com atalho para as Metas', () => {
    const { http, notices, check } = setup();
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    check();
    http.expectOne(LIST).flush(PENDING);

    const [toast] = notices.toasts();
    expect(toast.message).toBe('Há aporte automático não realizado por falta de saldo.');
    expect(toast.tone).toBe('warning');
    expect(toast.message).not.toContain('R$');
    expect(toast.action?.label).toBe('Ver metas');
    notices.runAction(toast.id);
    expect(navigate).toHaveBeenCalledWith('/goals');
    expect(notices.toasts()).toHaveLength(0);
  });

  it('usa o caminho das metas configurado pelo app', () => {
    const { http, notices, check } = setup([{ provide: APP_PATHS, useValue: { transactions: '/l', accounts: '/c', goals: '/metas' } }]);
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    check();
    http.expectOne(LIST).flush(PENDING);
    notices.runAction(notices.toasts()[0].id);
    expect(navigate).toHaveBeenCalledWith('/metas');
  });

  it('só uma vez por sessão', () => {
    const { http, notices, check } = setup();
    check();
    http.expectOne(LIST).flush(PENDING);
    check();
    http.expectNone(LIST);
    expect(notices.toasts()).toHaveLength(1);
  });

  it('duas aberturas seguidas antes da resposta não duplicam o toast', () => {
    const { http, notices, check } = setup();
    check();
    check();
    http.match(LIST).forEach((r) => r.flush(PENDING));
    expect(notices.toasts()).toHaveLength(1);
  });

  it.each([
    ['sem o campo (cópia antiga)', summary()],
    ['sem pendência', summary([])],
  ])('%s não mostra nada, e a próxima abertura do painel confere de novo', (_name, body) => {
    const { http, notices, check } = setup();
    check();
    http.expectOne(LIST).flush(body);
    expect(notices.toasts()).toHaveLength(0);
    check();
    http.expectOne(LIST).flush(PENDING);
    expect(notices.toasts()).toHaveLength(1);
  });

  it('falha ao buscar as metas não gera erro e tenta de novo depois', () => {
    const { http, notices, alert, check } = setup();
    const error = jest.fn();
    alert.check().subscribe({ error });
    http.expectOne(LIST).flush({}, { status: 500, statusText: 'Server Error' });
    expect(error).not.toHaveBeenCalled();
    expect(notices.toasts()).toHaveLength(0);
    check();
    http.expectOne(LIST).flush(PENDING);
    expect(notices.toasts()).toHaveLength(1);
  });

  it('sair tira o toast, ignora resposta atrasada do usuário anterior e volta a avisar', () => {
    const { http, notices, check } = setup();
    check();
    const late = http.expectOne(LIST);
    TestBed.inject(SessionService).endLocalSession();
    late.flush(PENDING);
    expect(notices.toasts()).toHaveLength(0);

    check();
    http.expectOne(LIST).flush(PENDING);
    expect(notices.toasts()).toHaveLength(1);
    TestBed.inject(SessionService).endLocalSession();
    expect(notices.toasts()).toHaveLength(0);
    check();
    http.expectOne(LIST).flush(PENDING);
    expect(notices.toasts()).toHaveLength(1);
  });

  it('entrar de novo (outro usuário) reinicia o aviso', () => {
    const { http, notices, check } = setup();
    check();
    http.expectOne(LIST).flush(PENDING);
    TestBed.inject(SessionService).login({ email: 'b@x.com', password: 'x' }).subscribe();
    http.expectOne(`${API}/auth/login`).flush({ accessToken: 'a', expiresIn: 900 });
    expect(notices.toasts()).toHaveLength(0);
    check();
    http.expectOne(LIST).flush(PENDING);
    expect(notices.toasts()).toHaveLength(1);
  });

  it('com a tela coberta (app bloqueado) espera o desbloqueio para mostrar', () => {
    const covered = signal(true);
    const { http, notices, check } = setup([{ provide: SCREEN_COVERED, useValue: covered }]);
    check();
    http.expectOne(LIST).flush(PENDING);
    TestBed.tick();
    expect(notices.toasts()).toHaveLength(0);

    covered.set(false);
    TestBed.tick();
    expect(notices.toasts()).toHaveLength(1);
  });
});
