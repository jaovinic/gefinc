package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.alert.AlertDtos.AlertPreferenceInput;
import com.jvtech.gefinc.alert.AlertDtos.AlertPreferenceView;
import com.jvtech.gefinc.alert.AlertDtos.FinancialAlertListView;
import com.jvtech.gefinc.alert.AlertDtos.FinancialAlertView;
import com.jvtech.gefinc.common.error.ApiException;
import java.time.Clock;
import java.time.Instant;
import java.time.YearMonth;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AlertService {

  private final FinancialAlertRepository alerts;
  private final AlertPreferenceRepository preferences;
  private final Clock clock;

  public AlertService(
      FinancialAlertRepository alerts, AlertPreferenceRepository preferences, Clock clock) {
    this.alerts = alerts;
    this.preferences = preferences;
    this.clock = clock;
  }

  @Transactional(readOnly = true)
  public FinancialAlertListView list(long userId, boolean includeRead, boolean includeDismissed) {
    List<FinancialAlertView> items =
        alerts.findForUser(userId, includeRead, includeDismissed).stream()
            .map(AlertService::toView)
            .toList();
    int unreadCount =
        Math.toIntExact(alerts.countByUserIdAndReadAtIsNullAndDismissedAtIsNull(userId));
    return new FinancialAlertListView(unreadCount, items);
  }

  @Transactional
  public FinancialAlertView markRead(long userId, long alertId) {
    FinancialAlert alert =
        alerts
            .findByIdAndUserId(alertId, userId)
            .orElseThrow(() -> ApiException.notFound("Alerta não encontrado."));
    alert.markRead(clock.instant());
    return toView(alerts.saveAndFlush(alert));
  }

  @Transactional
  public FinancialAlertView dismiss(long userId, long alertId) {
    FinancialAlert alert =
        alerts
            .findByIdAndUserId(alertId, userId)
            .orElseThrow(() -> ApiException.notFound("Alerta não encontrado."));
    alert.dismiss(clock.instant());
    return toView(alerts.saveAndFlush(alert));
  }

  @Transactional(readOnly = true)
  public AlertPreferenceView getPreferences(long userId) {
    AlertPreference pref =
        preferences
            .findByUserId(userId)
            .orElseGet(() -> AlertPreference.defaults(userId, clock.instant()));
    return toPreferenceView(pref);
  }

  @Transactional
  public AlertPreferenceView updatePreferences(long userId, AlertPreferenceInput input) {
    Instant now = clock.instant();
    AlertPreference pref =
        preferences.findByUserId(userId).orElseGet(() -> AlertPreference.defaults(userId, now));
    pref.update(
        input.budgetAlertsEnabled(),
        input.cardClosingAlertsEnabled(),
        input.cardClosingDaysBefore(),
        input.lowLimitAlertsEnabled(),
        input.cashflowAlertsEnabled(),
        input.atypicalSpendingAlertsEnabled(),
        now);
    return toPreferenceView(preferences.saveAndFlush(pref));
  }

  private static FinancialAlertView toView(FinancialAlert alert) {
    return new FinancialAlertView(
        alert.getId(),
        alert.getType(),
        alert.getSeverity(),
        alert.getTitle(),
        alert.getMessage(),
        alert.getResourceType(),
        alert.getResourceId(),
        alert.getReferenceMonth() != null ? YearMonth.from(alert.getReferenceMonth()) : null,
        alert.getReadAt(),
        alert.getDismissedAt(),
        alert.getCreatedAt());
  }

  private static AlertPreferenceView toPreferenceView(AlertPreference pref) {
    return new AlertPreferenceView(
        pref.isBudgetAlertsEnabled(),
        pref.isCardClosingAlertsEnabled(),
        pref.getCardClosingDaysBefore(),
        pref.isLowLimitAlertsEnabled(),
        pref.isCashflowAlertsEnabled(),
        pref.isAtypicalSpendingAlertsEnabled());
  }
}
