import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL, CLIENT_KIND, MemoryTokenStore, SessionService, TokenStore } from '@gefinc/ui-shared';
import { LogoutAction } from '../core/logout';
import { AppLockService } from '../lock/app-lock.service';
import { DevicePreferences } from '../lock/device-preferences';
import { RemindersService } from '../reminders/reminders.service';
import { optionLabels, pickOption, selectTrigger } from '../../test/testbed';
import { SettingsPage } from './settings.page';

describe('Minha conta (app móvel)', () => {
  const logout = { run: jest.fn() };
  const lockPrefs = signal({ enabled: false, timeoutMinutes: 1 });
  const reminderPrefs = signal({ dueTomorrow: false, dueToday: false, overdue: false, hour: 9 });
  const remindersService = {
    setKind: jest.fn(async (): Promise<unknown> => ({ ok: true })),
    setHour: jest.fn(async () => undefined),
  };
  const lockService = {
    enable: jest.fn(async (): Promise<unknown> => ({ ok: true })),
    disable: jest.fn(async (): Promise<unknown> => ({ ok: true })),
  };

  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: 'http://api.test/api/v1' },
        { provide: CLIENT_KIND, useValue: 'mobile' },
        { provide: TokenStore, useClass: MemoryTokenStore },
        { provide: LogoutAction, useValue: logout },
        { provide: DevicePreferences, useValue: { lock: lockPrefs, reminders: reminderPrefs } },
        { provide: RemindersService, useValue: remindersService },
        { provide: AppLockService, useValue: lockService },
      ],
    });
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('http://api.test/api/v1/auth/me').flush({ id: 1, email: 'ana@example.com', name: 'Ana', createdAt: '2026-01-01T00:00:00Z' });
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, http };
  }

  beforeEach(() => {
    logout.run.mockReset();
    lockPrefs.set({ enabled: false, timeoutMinutes: 1 });
    reminderPrefs.set({ dueTomorrow: false, dueToday: false, overdue: false, hour: 9 });
    remindersService.setKind.mockClear().mockResolvedValue({ ok: true });
    remindersService.setHour.mockClear();
    lockService.enable.mockClear().mockResolvedValue({ ok: true });
    lockService.disable.mockClear().mockResolvedValue({ ok: true });
  });
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('tem um único título da página e o botão de sair', () => {
    const { el } = setup();

    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toContain('Minha conta');
    const sair = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Sair') as HTMLButtonElement;
    sair.click();
    expect(logout.run).toHaveBeenCalledTimes(1);
  });

  it('inclui a exclusão da conta, que exige a senha e mostra o prazo de 30 dias', () => {
    const { el } = setup();

    expect(Array.from(el.querySelectorAll('h2')).map((h) => h.textContent?.trim())).toContain('Excluir minha conta');
    expect(el.textContent).toContain('30 dias');
    expect(el.querySelector('#password')).not.toBeNull();
  });

  it('exclusão agendada informa a data limite e encerra a sessão local', () => {
    const { el, fixture, http } = setup();
    const session = TestBed.inject(SessionService);
    session.authenticated.set(true);
    const input = el.querySelector('#password') as HTMLInputElement;
    input.value = 'senha-forte-123';
    input.dispatchEvent(new Event('input'));
    (input.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    (el.querySelector('[data-testid="confirm-confirm"]') as HTMLButtonElement).click();

    http.expectOne('http://api.test/api/v1/auth/account-deletion').flush({ deletionDate: '2026-12-10' }, { status: 202, statusText: 'Accepted' });
    fixture.detectChanges();

    expect(el.querySelector('[role="status"]')?.textContent).toContain('10/12/2026');
    expect(session.authenticated()).toBe(false);
  });

  it('erro de senha na exclusão aparece em português sem encerrar a sessão', () => {
    const { el, fixture, http } = setup();
    const session = TestBed.inject(SessionService);
    session.authenticated.set(true);
    const input = el.querySelector('#password') as HTMLInputElement;
    input.value = 'errada-errada';
    input.dispatchEvent(new Event('input'));
    (input.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    (el.querySelector('[data-testid="confirm-confirm"]') as HTMLButtonElement).click();

    http.expectOne('http://api.test/api/v1/auth/account-deletion').flush({ code: 'INVALID_CREDENTIALS' }, { status: 401, statusText: 'Unauthorized' });
    fixture.detectChanges();

    expect(el.querySelector('[role="alert"]')?.textContent).toContain('E-mail ou senha incorretos.');
    expect(session.authenticated()).toBe(true);
  });

  describe('bloqueio por biometria', () => {
    const toggle = (el: HTMLElement) => el.querySelector('input[role="switch"][aria-label="Bloquear o app com biometria"]') as HTMLInputElement;
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('vem desligado, com o tempo de bloqueio', async () => {
      const { el, fixture } = setup();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(toggle(el).checked).toBe(false);
      expect(optionLabels(fixture, 'Bloquear depois de')).toEqual(['Na hora', '1 minuto', '5 minutos']);
      expect(selectTrigger(el, 'Bloquear depois de').textContent).toContain('1 minuto');
      expect(el.textContent).not.toContain('capturas de tela');
    });

    it('ativar pede a biometria com o tempo escolhido e mostra o resultado', async () => {
      const { el, fixture } = setup();
      pickOption(fixture, 'Bloquear depois de', '5 minutos');

      toggle(el).click();
      await flush();
      fixture.detectChanges();

      expect(lockService.enable).toHaveBeenCalledWith(5);
    });

    it('sem biometria cadastrada explica como habilitar e não liga', async () => {
      lockService.enable.mockResolvedValue({ ok: false, reason: 'unavailable', message: 'Cadastre uma digital nas configurações do aparelho.' });
      const { el, fixture } = setup();

      toggle(el).click();
      await flush();
      fixture.detectChanges();

      expect(el.querySelector('[data-testid="lock-feedback"]')?.textContent).toContain('Cadastre uma digital');
    });

    it('com o bloqueio ligado, desligar pede confirmação pela biometria', async () => {
      lockPrefs.set({ enabled: true, timeoutMinutes: 1 });
      const { el, fixture } = setup();
      expect(toggle(el).checked).toBe(true);

      toggle(el).click();
      await flush();
      fixture.detectChanges();

      expect(lockService.disable).toHaveBeenCalled();
    });
  });

  describe('lembretes de vencimento', () => {
    const sw = (el: HTMLElement, label: string) => el.querySelector(`input[role="switch"][aria-label="${label}"]`) as HTMLInputElement;
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('mostra os três tipos de aviso desligados e o horário padrão das 9h', async () => {
      const { el, fixture } = setup();
      await fixture.whenStable();
      fixture.detectChanges();

      for (const label of ['Contas que vencem amanhã', 'Contas que vencem hoje', 'Contas atrasadas']) {
        expect(sw(el, label).checked).toBe(false);
      }
      expect(selectTrigger(el, 'Horário dos lembretes').textContent).toContain('9h');
      expect(optionLabels(fixture, 'Horário dos lembretes')).toHaveLength(24);
      expect(el.textContent).toContain('só quantidade');
    });

    it('ligar um tipo pede ao serviço (que cuida da permissão) e vale na hora', async () => {
      const { el } = setup();

      sw(el, 'Contas que vencem hoje').click();
      await flush();

      expect(remindersService.setKind).toHaveBeenCalledWith('dueToday', true);
    });

    it('permissão negada mostra como liberar e desfaz a chave', async () => {
      remindersService.setKind.mockResolvedValue({ ok: false, message: 'Libere as notificações nas configurações do aparelho.' });
      const { el, fixture } = setup();

      sw(el, 'Contas atrasadas').click();
      await flush();
      fixture.detectChanges();

      expect(el.querySelector('[data-testid="reminders-feedback"]')?.textContent).toContain('configurações do aparelho');
      expect(sw(el, 'Contas atrasadas').checked).toBe(false);
    });

    it('mudar o horário reagenda', async () => {
      const { fixture } = setup();
      pickOption(fixture, 'Horário dos lembretes', '20h');
      await flush();

      expect(remindersService.setHour).toHaveBeenCalledWith(20);
    });
  });
});
