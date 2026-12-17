package com.jvtech.gefinc.alert;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.time.YearMonth;
import java.util.List;

public final class AlertDtos {

  private AlertDtos() {}

  public record FinancialAlertView(
      long id,
      AlertType type,
      AlertSeverity severity,
      String title,
      String message,
      AlertResourceType resourceType,
      Long resourceId,
      YearMonth referenceMonth,
      Instant readAt,
      Instant dismissedAt,
      Instant createdAt) {
    /** Sem dados do usuário em logs (FR-003). */
    @Override
    public String toString() {
      return "FinancialAlertView[REDACTED]";
    }
  }

  public record FinancialAlertListView(int unreadCount, List<FinancialAlertView> items) {
    /** Sem dados do usuário em logs (FR-003). */
    @Override
    public String toString() {
      return "FinancialAlertListView[REDACTED]";
    }
  }

  public record AlertPreferenceView(
      boolean budgetAlertsEnabled,
      boolean cardClosingAlertsEnabled,
      int cardClosingDaysBefore,
      boolean lowLimitAlertsEnabled,
      boolean cashflowAlertsEnabled,
      boolean atypicalSpendingAlertsEnabled) {
    /** Sem dados do usuário em logs (FR-003). */
    @Override
    public String toString() {
      return "AlertPreferenceView[REDACTED]";
    }
  }

  public record AlertPreferenceInput(
      @NotNull Boolean budgetAlertsEnabled,
      @NotNull Boolean cardClosingAlertsEnabled,
      @NotNull
          @Min(value = 1, message = "Informe um valor entre 1 e 15 dias.")
          @Max(value = 15, message = "Informe um valor entre 1 e 15 dias.")
          Integer cardClosingDaysBefore,
      @NotNull Boolean lowLimitAlertsEnabled,
      @NotNull Boolean cashflowAlertsEnabled,
      @NotNull Boolean atypicalSpendingAlertsEnabled) {
    /** Sem dados do usuário em logs (FR-003). */
    @Override
    public String toString() {
      return "AlertPreferenceInput[REDACTED]";
    }
  }

  public record AlertCandidate(
      AlertType type,
      AlertSeverity severity,
      String title,
      String message,
      String referenceKey,
      AlertResourceType resourceType,
      Long resourceId,
      YearMonth referenceMonth) {
    /** Sem dados do usuário em logs (FR-003). */
    @Override
    public String toString() {
      return "AlertCandidate[REDACTED]";
    }
  }
}
