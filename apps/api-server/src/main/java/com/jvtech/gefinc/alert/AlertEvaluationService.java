package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.alert.AlertDtos.AlertCandidate;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Orquestra os avaliadores de alertas inteligentes para um usuário e persiste de forma idempotente
 * ({@code ON CONFLICT DO NOTHING}) respeitando as preferências configuradas.
 */
@Service
public class AlertEvaluationService {

  private final AlertPreferenceRepository preferences;
  private final FinancialAlertRepository alerts;
  private final BudgetAlertEvaluator budgetEvaluator;
  private final CardAlertEvaluator cardEvaluator;
  private final CashflowAlertEvaluator cashflowEvaluator;
  private final AtypicalSpendingEvaluator atypicalEvaluator;
  private final Clock clock;

  public AlertEvaluationService(
      AlertPreferenceRepository preferences,
      FinancialAlertRepository alerts,
      BudgetAlertEvaluator budgetEvaluator,
      CardAlertEvaluator cardEvaluator,
      CashflowAlertEvaluator cashflowEvaluator,
      AtypicalSpendingEvaluator atypicalEvaluator,
      Clock clock) {
    this.preferences = preferences;
    this.alerts = alerts;
    this.budgetEvaluator = budgetEvaluator;
    this.cardEvaluator = cardEvaluator;
    this.cashflowEvaluator = cashflowEvaluator;
    this.atypicalEvaluator = atypicalEvaluator;
    this.clock = clock;
  }

  @Transactional
  public int evaluateForUser(long userId) {
    Instant now = clock.instant();
    LocalDate today = LocalDate.now(clock);
    AlertPreference prefs =
        preferences.findByUserId(userId).orElseGet(() -> AlertPreference.defaults(userId, now));

    List<AlertCandidate> candidates = new ArrayList<>();
    if (prefs.isBudgetAlertsEnabled()) {
      candidates.addAll(budgetEvaluator.evaluate(userId, today));
    }
    if (prefs.isCardClosingAlertsEnabled() || prefs.isLowLimitAlertsEnabled()) {
      candidates.addAll(cardEvaluator.evaluate(userId, today, prefs));
    }
    if (prefs.isCashflowAlertsEnabled()) {
      candidates.addAll(cashflowEvaluator.evaluate(userId, today));
    }
    if (prefs.isAtypicalSpendingAlertsEnabled()) {
      candidates.addAll(atypicalEvaluator.evaluate(userId, today));
    }

    int inserted = 0;
    for (AlertCandidate candidate : candidates) {
      inserted +=
          alerts.insertIfAbsent(
              userId,
              candidate.type().name(),
              candidate.severity().name(),
              candidate.title(),
              candidate.message(),
              candidate.referenceKey(),
              candidate.resourceType() != null ? candidate.resourceType().name() : null,
              candidate.resourceId(),
              candidate.referenceMonth() != null ? candidate.referenceMonth().atDay(1) : null,
              now);
    }
    return inserted;
  }
}
