import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { AlertPreference } from '@gefinc/core-models';
import { AlertsApi } from '../api/alerts.api';
import { AlertPreferencesCard } from './alert-preferences-card';

const INITIAL_PREFS: AlertPreference = {
  budgetAlertsEnabled: true,
  cardClosingAlertsEnabled: true,
  cardClosingDaysBefore: 3,
  lowLimitAlertsEnabled: true,
  cashflowAlertsEnabled: true,
  atypicalSpendingAlertsEnabled: true,
};

describe('AlertPreferencesCard', () => {
  let fixture: ComponentFixture<AlertPreferencesCard>;
  let api: jest.Mocked<Pick<AlertsApi, 'getPreferences' | 'updatePreferences'>>;

  beforeEach(async () => {
    api = {
      getPreferences: jest.fn().mockReturnValue(of(INITIAL_PREFS)),
      updatePreferences: jest.fn().mockImplementation((input) => of(input)),
    };

    await TestBed.configureTestingModule({
      imports: [AlertPreferencesCard],
      providers: [{ provide: AlertsApi, useValue: api }],
    }).compileComponents();

    fixture = TestBed.createComponent(AlertPreferencesCard);
    fixture.detectChanges();
  });

  it('carrega preferências e alterna um interruptor salvando na API', () => {
    const el: HTMLElement = fixture.nativeElement;
    const budgetToggle = el.querySelector<HTMLInputElement>('input[aria-label="Alertas de orçamento"]');
    expect(budgetToggle).not.toBeNull();
    if (!budgetToggle) return;
    expect(budgetToggle.checked).toBe(true);

    budgetToggle.checked = false;
    budgetToggle.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(api.updatePreferences).toHaveBeenCalledWith({
      ...INITIAL_PREFS,
      budgetAlertsEnabled: false,
    });
  });
});
