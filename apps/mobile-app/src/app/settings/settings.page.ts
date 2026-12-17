import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Capacitor } from '@capacitor/core';
import { GlassToggle, Icon, Select, ThemeToggle, type SelectOption } from '@gefinc/ui-shared';
import { AlertPreferencesCard } from '@gefinc/ui-shared/pages';
import { AppLockService } from '../lock/app-lock.service';
import { DevicePreferences } from '../lock/device-preferences';
import { nativeDoubles } from '../native/native-ports';
import { ReminderKindKey, RemindersService } from '../reminders/reminders.service';

/**
 * Configurações do app: aparência (tema e desfoque), bloqueio por biometria (só no Android e no iOS) e
 * lembretes de vencimento. O que é da conta fica em Minha conta.
 */
@Component({
  selector: 'gef-settings-page',
  imports: [AlertPreferencesCard, FormsModule, GlassToggle, Icon, Select, ThemeToggle],
  template: `
    <section class="mx-auto max-w-2xl space-y-6">
      <h1 class="text-title-lg font-bold">Configurações</h1>

      <section class="space-y-3 gef-card p-4" aria-labelledby="appearance-title">
        <h2 id="appearance-title" class="text-title-md font-bold">Aparência</h2>
        <p class="text-body-base text-gefinc-muted">Escolha o tema claro, o escuro ou siga o do seu aparelho.</p>
        <gef-theme-toggle />
        <div class="border-t border-gefinc-border pt-3">
          <gef-glass-toggle />
        </div>
      </section>

      @if (showLock) {
        <section class="space-y-3 gef-card p-4" aria-labelledby="lock-title">
          <h2 id="lock-title" class="flex items-center gap-2 text-title-md font-bold"><gef-icon name="shield" [size]="18" />Bloqueio por biometria</h2>
          <p class="text-body-base text-gefinc-muted">
            Peça a digital ou o rosto para abrir o aplicativo e proteger seus dados financeiros se outra pessoa usar o aparelho.
          </p>
          <label class="gef-switch-row">
            <input
              type="checkbox"
              role="switch"
              class="gef-switch"
              aria-label="Bloquear o app com biometria"
              [checked]="prefs.lock().enabled"
              (change)="toggleLock($event)"
            />
            <span>Bloquear o app com biometria</span>
          </label>
          <gef-select label="Bloquear depois de" [options]="timeoutOptions" [ngModel]="timeout()" (ngModelChange)="changeTimeout($event)" />
          @if (feedback(); as text) {
            <p data-testid="lock-feedback" class="gef-alert-warning" role="status">{{ text }}</p>
          }
        </section>
      }

      <section class="space-y-3 gef-card p-4" aria-labelledby="reminders-title">
        <h2 id="reminders-title" class="text-title-md font-bold">Lembretes de vencimento</h2>
        <p class="text-body-base text-gefinc-muted">
          Avisos no aparelho antes das contas vencerem. O texto mostra só quantidade e tipo, sem valores nem nomes.
        </p>
        @for (kind of kinds; track kind.key) {
          <label class="gef-switch-row">
            <input
              type="checkbox"
              role="switch"
              class="gef-switch"
              [attr.aria-label]="kind.label"
              [checked]="prefs.reminders()[kind.key]"
              (change)="toggleReminder($event, kind.key)"
            />
            <span>{{ kind.label }}</span>
          </label>
        }
        <gef-select label="Horário dos lembretes" [options]="hours" [ngModel]="prefs.reminders().hour" (ngModelChange)="changeHour($event)" />
        @if (remindersFeedback(); as text) {
          <p data-testid="reminders-feedback" class="gef-alert-warning" role="status">{{ text }}</p>
        }
      </section>

      <gef-alert-preferences-card />
    </section>
  `,
})
export class SettingsPage {
  /** O navegador (web no celular) não tem o bloqueio; os dublês de teste (só em desenvolvimento) simulam o aparelho. */
  protected readonly showLock = Capacitor.isNativePlatform() || !!nativeDoubles()?.biometric;
  protected readonly prefs = inject(DevicePreferences);
  private readonly lock = inject(AppLockService);
  private readonly reminders = inject(RemindersService);

  protected readonly kinds: { key: ReminderKindKey; label: string }[] = [
    { key: 'dueTomorrow', label: 'Contas que vencem amanhã' },
    { key: 'dueToday', label: 'Contas que vencem hoje' },
    { key: 'overdue', label: 'Contas atrasadas' },
  ];
  protected readonly hours: SelectOption[] = Array.from({ length: 24 }, (_, i) => ({ value: i, label: `${i}h` }));
  protected readonly timeoutOptions: SelectOption[] = [
    { value: 0, label: 'Na hora' },
    { value: 1, label: '1 minuto' },
    { value: 5, label: '5 minutos' },
  ];
  protected readonly remindersFeedback = signal<string | null>(null);

  protected readonly timeout = signal(this.prefs.lock().timeoutMinutes);
  protected readonly feedback = signal<string | null>(null);

  protected async toggleLock(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const wanted = input.checked;
    this.feedback.set(null);
    const result = wanted ? await this.lock.enable(this.timeout()) : await this.lock.disable();
    if (!result.ok) {
      input.checked = !wanted;
      this.feedback.set(result.message);
    }
  }

  protected async toggleReminder(event: Event, kind: ReminderKindKey): Promise<void> {
    const input = event.target as HTMLInputElement;
    const wanted = input.checked;
    this.remindersFeedback.set(null);
    const result = await this.reminders.setKind(kind, wanted);
    if (!result.ok) {
      input.checked = !wanted;
      this.remindersFeedback.set(result.message);
    }
  }

  protected changeHour(hour: number | string | null): Promise<void> {
    return this.reminders.setHour(Number(hour));
  }

  protected async changeTimeout(value: number | string | null): Promise<void> {
    const minutes = Number(value);
    this.timeout.set(minutes);
    if (this.prefs.lock().enabled) {
      await this.prefs.setLock({ timeoutMinutes: minutes });
    }
  }
}
