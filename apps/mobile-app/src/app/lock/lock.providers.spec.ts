import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SCREEN_COVERED, SessionService } from '@gefinc/ui-shared';
import { SecureTokenStore } from '../core/secure-token-store';
import { BIOMETRIC_PORT } from '../native/native-ports';
import { AppLockService } from './app-lock.service';
import { DevicePreferences } from './device-preferences';
import { provideLock } from './lock.providers';

jest.mock('@capacitor/app', () => ({ App: { addListener: jest.fn(async () => undefined) } }));

describe('provideLock', () => {
  it('SCREEN_COVERED acompanha o bloqueio do app', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideLock(),
        { provide: SecureTokenStore, useValue: { load: async () => undefined } },
        { provide: SessionService, useValue: { authenticated: signal(true) } },
        {
          provide: DevicePreferences,
          useValue: { lock: signal({ enabled: true, timeoutMinutes: 1 }), load: async () => undefined },
        },
        { provide: BIOMETRIC_PORT, useValue: { authenticate: async () => undefined } },
      ],
    });
    const covered = TestBed.inject(SCREEN_COVERED);
    const lock = TestBed.inject(AppLockService);

    await lock.start();
    expect(covered()).toBe(true);

    await lock.unlock();
    expect(covered()).toBe(false);
  });
});
