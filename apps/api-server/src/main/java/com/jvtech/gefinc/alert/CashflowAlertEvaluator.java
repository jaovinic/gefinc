package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.alert.AlertDtos.AlertCandidate;
import com.jvtech.gefinc.dashboard.CashflowService;
import com.jvtech.gefinc.dashboard.CashflowService.Daily;
import com.jvtech.gefinc.dashboard.CashflowService.Day;
import java.math.BigDecimal;
import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;

/**
 * Avalia alertas de saldo projetado negativo nos próximos 15 dias ({@code [today, today + 15]}),
 * cruzando virada de mês quando necessário.
 */
@Component
public class CashflowAlertEvaluator {

  static final int HORIZON_DAYS = 15;

  private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");
  private static final DateTimeFormatter DATE_BR = DateTimeFormatter.ofPattern("dd/MM");

  private final CashflowService cashflowService;

  public CashflowAlertEvaluator(CashflowService cashflowService) {
    this.cashflowService = cashflowService;
  }

  public List<AlertCandidate> evaluate(long userId, LocalDate today) {
    LocalDate horizonEnd = today.plusDays(HORIZON_DAYS);
    YearMonth startMonth = YearMonth.from(today);
    YearMonth endMonth = YearMonth.from(horizonEnd);

    List<Day> windowDays = new ArrayList<>();
    Daily firstDaily = cashflowService.dailyCashflow(userId, startMonth);
    if (firstDaily != null && firstDaily.days() != null) {
      windowDays.addAll(firstDaily.days());
    }
    if (!endMonth.equals(startMonth)) {
      Daily secondDaily = cashflowService.dailyCashflow(userId, endMonth);
      if (secondDaily != null && secondDaily.days() != null) {
        windowDays.addAll(secondDaily.days());
      }
    }

    Day firstNegative = null;
    Day lowestNegative = null;
    for (Day day : windowDays) {
      if (day.date().isBefore(today) || day.date().isAfter(horizonEnd)) {
        continue;
      }
      if (day.projectedBalance().signum() < 0) {
        if (firstNegative == null) {
          firstNegative = day;
        }
        if (lowestNegative == null
            || day.projectedBalance().compareTo(lowestNegative.projectedBalance()) < 0) {
          lowestNegative = day;
        }
      }
    }

    if (firstNegative == null) {
      return List.of();
    }

    YearMonth targetMonth = YearMonth.from(firstNegative.date());
    String detail =
        lowestNegative != null && !lowestNegative.date().equals(firstNegative.date())
            ? String.format(
                PT_BR,
                "Seu saldo projetado fica negativo em %s (%s) e pode atingir %s em %s.",
                firstNegative.date().format(DATE_BR),
                formatBrl(firstNegative.projectedBalance()),
                formatBrl(lowestNegative.projectedBalance()),
                lowestNegative.date().format(DATE_BR))
            : String.format(
                PT_BR,
                "Seu saldo projetado fica negativo em %s (%s). Revise seus próximos vencimentos.",
                firstNegative.date().format(DATE_BR),
                formatBrl(firstNegative.projectedBalance()));

    return List.of(
        new AlertCandidate(
            AlertType.CASHFLOW_NEGATIVE,
            AlertSeverity.CRITICAL,
            "Saldo projetado negativo nos próximos 15 dias",
            detail,
            "CASHFLOW_NEGATIVE:" + targetMonth,
            AlertResourceType.CASHFLOW,
            null,
            targetMonth));
  }

  private static String formatBrl(BigDecimal value) {
    return NumberFormat.getCurrencyInstance(PT_BR).format(value);
  }
}
