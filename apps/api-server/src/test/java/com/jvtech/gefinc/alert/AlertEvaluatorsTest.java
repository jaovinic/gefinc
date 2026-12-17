package com.jvtech.gefinc.alert;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.alert.AlertDtos.AlertCandidate;
import com.jvtech.gefinc.budget.BudgetScope;
import com.jvtech.gefinc.budget.BudgetService;
import com.jvtech.gefinc.budget.BudgetService.BudgetsSummary;
import com.jvtech.gefinc.budget.BudgetService.CategoryBudgetItem;
import com.jvtech.gefinc.budget.BudgetStatus;
import com.jvtech.gefinc.dashboard.CashflowService;
import com.jvtech.gefinc.dashboard.CashflowService.Daily;
import com.jvtech.gefinc.dashboard.CashflowService.Day;
import com.jvtech.gefinc.invoice.CardLimitCalculator;
import java.lang.reflect.Field;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class AlertEvaluatorsTest {

  private static final long USER_ID = 42L;

  @Test
  void budgetEvaluatorEmiteWarningEExceededIgnorandoOk() {
    BudgetService budgetService = mock(BudgetService.class);
    YearMonth month = YearMonth.of(2026, 11);
    when(budgetService.summary(USER_ID, month))
        .thenReturn(
            new BudgetsSummary(
                month,
                new BigDecimal("3000.00"),
                new BigDecimal("2500.00"),
                new BigDecimal("500.00"),
                83.3,
                BudgetStatus.WARNING,
                List.of(
                    new CategoryBudgetItem(
                        1L,
                        "Alimentação",
                        "#ef4444",
                        new BigDecimal("1000.00"),
                        new BigDecimal("1050.00"),
                        new BigDecimal("-50.00"),
                        105.0,
                        BudgetStatus.EXCEEDED,
                        BudgetScope.DEFAULT,
                        true,
                        new BigDecimal("1000.00"),
                        null),
                    new CategoryBudgetItem(
                        2L,
                        "Lazer",
                        "#3b82f6",
                        new BigDecimal("1000.00"),
                        new BigDecimal("820.00"),
                        new BigDecimal("180.00"),
                        82.0,
                        BudgetStatus.WARNING,
                        BudgetScope.DEFAULT,
                        true,
                        new BigDecimal("1000.00"),
                        null),
                    new CategoryBudgetItem(
                        3L,
                        "Transporte",
                        "#22c55e",
                        new BigDecimal("1000.00"),
                        new BigDecimal("630.00"),
                        new BigDecimal("370.00"),
                        63.0,
                        BudgetStatus.OK,
                        BudgetScope.DEFAULT,
                        true,
                        new BigDecimal("1000.00"),
                        null))));

    BudgetAlertEvaluator evaluator = new BudgetAlertEvaluator(budgetService);
    List<AlertCandidate> result = evaluator.evaluate(USER_ID, LocalDate.of(2026, 11, 10));

    assertThat(result).hasSize(2);
    assertThat(result.get(0).type()).isEqualTo(AlertType.BUDGET_EXCEEDED);
    assertThat(result.get(0).severity()).isEqualTo(AlertSeverity.CRITICAL);
    assertThat(result.get(0).referenceKey()).isEqualTo("BUDGET_EXCEEDED:1:2026-11");
    assertThat(result.get(0).resourceType()).isEqualTo(AlertResourceType.BUDGET);
    assertThat(result.get(0).resourceId()).isEqualTo(1L);

    assertThat(result.get(1).type()).isEqualTo(AlertType.BUDGET_WARNING);
    assertThat(result.get(1).severity()).isEqualTo(AlertSeverity.WARNING);
    assertThat(result.get(1).referenceKey()).isEqualTo("BUDGET_WARNING:2:2026-11");
  }

  @Test
  void cardEvaluatorAplicaClampEmFevereiroEEmitteLimiteBaixo() throws Exception {
    AccountRepository accounts = mock(AccountRepository.class);
    CardLimitCalculator limitCalc = mock(CardLimitCalculator.class);

    Account card = creditCard(10L, "Nubank", 31, 7, new BigDecimal("2000.00"));
    when(accounts.findActiveOfUser(USER_ID)).thenReturn(List.of(card));
    when(limitCalc.usedLimits(USER_ID, List.of(10L)))
        .thenReturn(Map.of(10L, new BigDecimal("1700.00")));

    CardAlertEvaluator evaluator = new CardAlertEvaluator(accounts, limitCalc);
    AlertPreference prefs = AlertPreference.defaults(USER_ID, Instant.now());

    // 26/02/2026: fechamento dia 31 sofre clamp para 28/02/2026 (faltam 2 dias <= 3)
    List<AlertCandidate> result = evaluator.evaluate(USER_ID, LocalDate.of(2026, 2, 26), prefs);

    assertThat(result).hasSize(2);
    AlertCandidate closing =
        result.stream()
            .filter(c -> c.type() == AlertType.CARD_CLOSING_SOON)
            .findFirst()
            .orElseThrow();
    assertThat(closing.referenceKey()).isEqualTo("CARD_CLOSING_SOON:10:2026-02-28");
    assertThat(closing.resourceType()).isEqualTo(AlertResourceType.CARD_INVOICE);
    assertThat(closing.referenceMonth()).isEqualTo(YearMonth.of(2026, 3));

    AlertCandidate lowLimit =
        result.stream().filter(c -> c.type() == AlertType.CARD_LOW_LIMIT).findFirst().orElseThrow();
    assertThat(lowLimit.severity()).isEqualTo(AlertSeverity.WARNING);
    assertThat(lowLimit.referenceKey()).isEqualTo("CARD_LOW_LIMIT:10:2026-02");
    assertThat(lowLimit.resourceType()).isEqualTo(AlertResourceType.ACCOUNT);
  }

  @Test
  void cardEvaluatorNaoEmiteLimiteBaixoQuandoDisponivelExatamente20PorCento() throws Exception {
    AccountRepository accounts = mock(AccountRepository.class);
    CardLimitCalculator limitCalc = mock(CardLimitCalculator.class);

    Account card = creditCard(11L, "Inter", 25, 5, new BigDecimal("1000.00"));
    when(accounts.findActiveOfUser(USER_ID)).thenReturn(List.of(card));
    when(limitCalc.usedLimits(USER_ID, List.of(11L)))
        .thenReturn(Map.of(11L, new BigDecimal("800.00")));

    CardAlertEvaluator evaluator = new CardAlertEvaluator(accounts, limitCalc);
    AlertPreference prefs = AlertPreference.defaults(USER_ID, Instant.now());

    List<AlertCandidate> result = evaluator.evaluate(USER_ID, LocalDate.of(2026, 11, 10), prefs);

    assertThat(result).isEmpty();
  }

  @Test
  void cashflowEvaluatorCruzaViradaDeMesEDetectaSaldoNegativoNosProximos15Dias() {
    CashflowService cashflowService = mock(CashflowService.class);
    LocalDate today = LocalDate.of(2026, 11, 25);

    when(cashflowService.dailyCashflow(USER_ID, YearMonth.of(2026, 11)))
        .thenReturn(
            new Daily(
                YearMonth.of(2026, 11),
                new BigDecimal("500.00"),
                new BigDecimal("200.00"),
                LocalDate.of(2026, 11, 30),
                List.of(
                    new Day(
                        LocalDate.of(2026, 11, 25),
                        BigDecimal.ZERO,
                        BigDecimal.ZERO,
                        new BigDecimal("500.00")),
                    new Day(
                        LocalDate.of(2026, 11, 30),
                        BigDecimal.ZERO,
                        new BigDecimal("300.00"),
                        new BigDecimal("200.00")))));
    when(cashflowService.dailyCashflow(USER_ID, YearMonth.of(2026, 12)))
        .thenReturn(
            new Daily(
                YearMonth.of(2026, 12),
                new BigDecimal("200.00"),
                new BigDecimal("-400.00"),
                LocalDate.of(2026, 12, 5),
                List.of(
                    new Day(
                        LocalDate.of(2026, 12, 5),
                        BigDecimal.ZERO,
                        new BigDecimal("600.00"),
                        new BigDecimal("-400.00")),
                    new Day(
                        LocalDate.of(2026, 12, 20),
                        BigDecimal.ZERO,
                        new BigDecimal("100.00"),
                        new BigDecimal("-500.00")))));

    CashflowAlertEvaluator evaluator = new CashflowAlertEvaluator(cashflowService);
    List<AlertCandidate> result = evaluator.evaluate(USER_ID, today);

    assertThat(result).hasSize(1);
    AlertCandidate candidate = result.get(0);
    assertThat(candidate.type()).isEqualTo(AlertType.CASHFLOW_NEGATIVE);
    assertThat(candidate.severity()).isEqualTo(AlertSeverity.CRITICAL);
    assertThat(candidate.referenceKey()).isEqualTo("CASHFLOW_NEGATIVE:2026-12");
    assertThat(candidate.referenceMonth()).isEqualTo(YearMonth.of(2026, 12));
    assertThat(candidate.message()).contains("05/12").doesNotContain("20/12");
  }

  private static Account creditCard(
      long id, String name, int closingDay, int dueDay, BigDecimal creditLimit) throws Exception {
    Account acc = new Account(USER_ID, name, AccountType.CREDIT_CARD, closingDay, dueDay);
    acc.setCreditLimit(creditLimit);
    Field idField = Account.class.getDeclaredField("id");
    idField.setAccessible(true);
    idField.set(acc, id);
    return acc;
  }
}
