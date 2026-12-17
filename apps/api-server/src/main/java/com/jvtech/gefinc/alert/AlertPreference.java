package com.jvtech.gefinc.alert;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "alert_preferences")
public class AlertPreference {

  public static final int DEFAULT_CARD_CLOSING_DAYS = 3;

  @Id
  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(name = "budget_alerts_enabled", nullable = false)
  private boolean budgetAlertsEnabled = true;

  @Column(name = "card_closing_alerts_enabled", nullable = false)
  private boolean cardClosingAlertsEnabled = true;

  @JdbcTypeCode(SqlTypes.SMALLINT)
  @Column(name = "card_closing_days_before", nullable = false)
  private int cardClosingDaysBefore = DEFAULT_CARD_CLOSING_DAYS;

  @Column(name = "low_limit_alerts_enabled", nullable = false)
  private boolean lowLimitAlertsEnabled = true;

  @Column(name = "cashflow_alerts_enabled", nullable = false)
  private boolean cashflowAlertsEnabled = true;

  @Column(name = "atypical_spending_alerts_enabled", nullable = false)
  private boolean atypicalSpendingAlertsEnabled = true;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected AlertPreference() {}

  public AlertPreference(
      long userId,
      boolean budgetAlertsEnabled,
      boolean cardClosingAlertsEnabled,
      int cardClosingDaysBefore,
      boolean lowLimitAlertsEnabled,
      boolean cashflowAlertsEnabled,
      boolean atypicalSpendingAlertsEnabled,
      Instant updatedAt) {
    this.userId = userId;
    this.budgetAlertsEnabled = budgetAlertsEnabled;
    this.cardClosingAlertsEnabled = cardClosingAlertsEnabled;
    this.cardClosingDaysBefore = cardClosingDaysBefore;
    this.lowLimitAlertsEnabled = lowLimitAlertsEnabled;
    this.cashflowAlertsEnabled = cashflowAlertsEnabled;
    this.atypicalSpendingAlertsEnabled = atypicalSpendingAlertsEnabled;
    this.updatedAt = updatedAt;
  }

  public static AlertPreference defaults(long userId, Instant now) {
    return new AlertPreference(
        userId, true, true, DEFAULT_CARD_CLOSING_DAYS, true, true, true, now);
  }

  public long getUserId() {
    return userId;
  }

  public boolean isBudgetAlertsEnabled() {
    return budgetAlertsEnabled;
  }

  public boolean isCardClosingAlertsEnabled() {
    return cardClosingAlertsEnabled;
  }

  public int getCardClosingDaysBefore() {
    return cardClosingDaysBefore;
  }

  public boolean isLowLimitAlertsEnabled() {
    return lowLimitAlertsEnabled;
  }

  public boolean isCashflowAlertsEnabled() {
    return cashflowAlertsEnabled;
  }

  public boolean isAtypicalSpendingAlertsEnabled() {
    return atypicalSpendingAlertsEnabled;
  }

  public Instant getUpdatedAt() {
    return updatedAt;
  }

  public void update(
      boolean budgetAlertsEnabled,
      boolean cardClosingAlertsEnabled,
      int cardClosingDaysBefore,
      boolean lowLimitAlertsEnabled,
      boolean cashflowAlertsEnabled,
      boolean atypicalSpendingAlertsEnabled,
      Instant now) {
    this.budgetAlertsEnabled = budgetAlertsEnabled;
    this.cardClosingAlertsEnabled = cardClosingAlertsEnabled;
    this.cardClosingDaysBefore = cardClosingDaysBefore;
    this.lowLimitAlertsEnabled = lowLimitAlertsEnabled;
    this.cashflowAlertsEnabled = cashflowAlertsEnabled;
    this.atypicalSpendingAlertsEnabled = atypicalSpendingAlertsEnabled;
    this.updatedAt = now;
  }

  /** Sem dados do usuário em logs (FR-003). */
  @Override
  public String toString() {
    return "AlertPreference[REDACTED]";
  }
}
