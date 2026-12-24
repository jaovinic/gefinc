import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SyncEngine } from '../offline/sync-engine';
import { AppUpdateService } from './app-update.service';
import { UpdateBanner } from './update-banner';

describe('UpdateBanner', () => {
  const available = signal(false);
  const syncing = signal(false);
  const apply = jest.fn(async () => undefined);

  function render() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AppUpdateService, useValue: { available, apply } },
        { provide: SyncEngine, useValue: { syncing } },
      ],
    });
    const fixture = TestBed.createComponent(UpdateBanner);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => {
    available.set(false);
    syncing.set(false);
    apply.mockClear();
  });

  it('não aparece sem versão nova', () => {
    expect(render().el.querySelector('[data-testid="update-banner"]')).toBeNull();
  });

  it('avisa que há versão nova e atualiza pelo botão', () => {
    const { fixture, el } = render();
    available.set(true);
    fixture.detectChanges();

    const banner = el.querySelector('[data-testid="update-banner"]') as HTMLElement;
    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.textContent).toContain('Nova versão disponível.');
    const button = banner.querySelector('button') as HTMLButtonElement;
    expect(button.textContent?.trim()).toBe('Atualizar');

    button.click();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('espera o envio das pendências terminar', () => {
    available.set(true);
    syncing.set(true);
    const { fixture, el } = render();

    const button = el.querySelector('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    syncing.set(false);
    fixture.detectChanges();
    expect(button.disabled).toBe(false);
  });
});
