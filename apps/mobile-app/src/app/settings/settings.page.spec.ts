import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { of } from 'rxjs';
import { API_BASE_URL, AlertsApi, CLIENT_KIND, MemoryTokenStore, TokenStore } from '@gefinc/ui-shared';
import { AppLockService } from '../lock/app-lock.service';
import { DevicePreferences } from '../lock/device-preferences';
import { RemindersService } from '../reminders/reminders.service';
import { optionLabels, pickOption, selectTrigger } from '../../test/testbed';
import { SettingsPage } from './settings.page';

describe('Configurações (app móvel)', () => {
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
  const alertsApi = {
    getPreferences: jest.fn(() =>
      of({
        budgetAlertsEnabled: true,
        cardClosingAlertsEnabled: true,
        cardClosingDaysBefore: 3,
        lowLimitAlertsEnabled: true,
        cashflowAlertsEnabled: true,
        atypicalSpendingAlertsEnabled: true,
      }),
    ),
    updatePreferences: jest.fn((input) => of(input)),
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
        { provide: DevicePreferences, useValue: { lock: lockPrefs, reminders: reminderPrefs } },
        { provide: RemindersService, useValue: remindersService },
        { provide: AlertsApi, useValue: alertsApi },
        { provide: AppLockService, useValue: lockService },
      ],
    });
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => {
    lockPrefs.set({ enabled: false, timeoutMinutes: 1 });
    reminderPrefs.set({ dueTomorrow: false, dueToday: false, overdue: false, hour: 9 });
    remindersService.setKind.mockClear().mockResolvedValue({ ok: true });
    remindersService.setHour.mockClear();
    lockService.enable.mockClear().mockResolvedValue({ ok: true });
    lockService.disable.mockClear().mockResolvedValue({ ok: true });
  });
  beforeEach(() => jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true));
  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.inject(HttpTestingController).verify();
  });

  it('tem um único título da página, com a aparência (tema e desfoque) e sem as opções da conta', () => {
    const { el } = setup();

    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toContain('Configurações');
    expect(el.querySelector('[role="radiogroup"][aria-label="Aparência"]')).not.toBeNull();
    expect(el.textContent).toContain('Desfoque (vidro)');
    expect(el.textContent).not.toContain('Excluir minha conta');
    expect(el.textContent).not.toContain('Alterar senha');
  });

  it('no web (celular) o bloqueio por biometria não aparece; os lembretes continuam', () => {
    jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const { el } = setup();

    expect(el.textContent).not.toContain('biometria');
    expect(el.textContent).toContain('Lembretes de vencimento');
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

  it('exibe o cartão de preferências de alertas inteligentes', () => {
    const { el } = setup();
    expect(el.querySelector('[data-testid="alert-preferences-card"]')).not.toBeNull();
    expect(el.textContent).toContain('Alertas inteligentes');
  });
});
