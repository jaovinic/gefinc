package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.alert.AlertDtos.AlertCandidate;
import com.jvtech.gefinc.budget.BudgetService;
import com.jvtech.gefinc.budget.BudgetService.BudgetsSummary;
import com.jvtech.gefinc.budget.BudgetService.CategoryBudgetItem;
import com.jvtech.gefinc.budget.BudgetStatus;
import java.math.BigDecimal;
import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;

/** Avalia alertas de orçamento (>= 80% alerta, >= 100% estourado) usando {@link BudgetService}. */
@Component
public class BudgetAlertEvaluator {

  private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");

  private final BudgetService budgetService;

  public BudgetAlertEvaluator(BudgetService budgetService) {
    this.budgetService = budgetService;
  }

  public List<AlertCandidate> evaluate(long userId, LocalDate today) {
    YearMonth month = YearMonth.from(today);
    BudgetsSummary summary = budgetService.summary(userId, month);
    List<AlertCandidate> candidates = new ArrayList<>();

    for (CategoryBudgetItem item : summary.items()) {
      if (item.status() == BudgetStatus.EXCEEDED) {
        candidates.add(
            new AlertCandidate(
                AlertType.BUDGET_EXCEEDED,
                AlertSeverity.CRITICAL,
                "Orçamento estourado: " + item.categoryName(),
                String.format(
                    PT_BR,
                    "Você gastou %s de %s (%.1f%%) em %s neste mês.",
                    formatBrl(item.spentAmount()),
                    formatBrl(item.limitAmount()),
                    item.usagePercent(),
                    item.categoryName()),
                "BUDGET_EXCEEDED:" + item.categoryId() + ":" + month,
                AlertResourceType.BUDGET,
                item.categoryId(),
                month));
      } else if (item.status() == BudgetStatus.WARNING) {
        candidates.add(
            new AlertCandidate(
                AlertType.BUDGET_WARNING,
                AlertSeverity.WARNING,
                "Orçamento próximo do limite: " + item.categoryName(),
                String.format(
                    PT_BR,
                    "Você já utilizou %.1f%% (%s de %s) do orçamento de %s neste mês.",
                    item.usagePercent(),
                    formatBrl(item.spentAmount()),
                    formatBrl(item.limitAmount()),
                    item.categoryName()),
                "BUDGET_WARNING:" + item.categoryId() + ":" + month,
                AlertResourceType.BUDGET,
                item.categoryId(),
                month));
      }
    }
    return candidates;
  }

  private static String formatBrl(BigDecimal value) {
    return NumberFormat.getCurrencyInstance(PT_BR).format(value);
  }
}
