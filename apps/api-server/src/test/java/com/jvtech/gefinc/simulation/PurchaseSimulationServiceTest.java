package com.jvtech.gefinc.simulation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.budget.BudgetScope;
import com.jvtech.gefinc.budget.BudgetService;
import com.jvtech.gefinc.budget.BudgetStatus;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.dashboard.CashflowService;
import com.jvtech.gefinc.dashboard.DashboardService;
import com.jvtech.gefinc.invoice.CardLimitCalculator;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.BudgetImpact;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.BudgetMonthImpact;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.CardLimitImpact;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.CardLimitStatus;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.CashflowImpact;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.CashflowMonthImpact;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.IncomeCommitmentImpact;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.PurchaseSimulationInput;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.PurchaseSimulationResult;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.SimulatedInstallment;
import com.jvtech.gefinc.simulation.PurchaseSimulationDtos.SimulationAlert;
import java.lang.reflect.Field;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class PurchaseSimulationServiceTest {

  private static final long USER_ID = 42L;
  private static final Clock CLOCK =
      Clock.fixed(Instant.parse("2026-11-10T12:00:00Z"), ZoneOffset.UTC);

  private AccountRepository accounts;
  private CategoryRepository categories;
  private CardLimitCalculator cardLimitCalculator;
  private BudgetService budgetService;
  private CashflowService cashflowService;
  private DashboardService dashboardService;
  private PurchaseSimulationService service;

  private Account checking;
  private Account card;
  private Category expenseCategory;

  @BeforeEach
  void setUp() throws Exception {
    accounts = mock(AccountRepository.class);
    categories = mock(CategoryRepository.class);
    cardLimitCalculator = mock(CardLimitCalculator.class);
    budgetService = mock(BudgetService.class);
    cashflowService = mock(CashflowService.class);
    dashboardService = mock(DashboardService.class);

    service =
        new PurchaseSimulationService(
            accounts,
            categories,
            cardLimitCalculator,
            budgetService,
            cashflowService,
            dashboardService,
            CLOCK);

    checking = new Account(USER_ID, "Itaú", AccountType.CHECKING, null, null);
    setId(checking, 1L);
    card = new Account(USER_ID, "Nubank", AccountType.CREDIT_CARD, 10, 17);
    card.setCreditLimit(new BigDecimal("2000.00"));
    setId(card, 2L);
    expenseCategory = new Category(USER_ID, "Eletrônicos", CategoryType.EXPENSE, "#00b4d8");
    setId(expenseCategory, 10L);

    when(accounts.findByIdAndUserId(1L, USER_ID)).thenReturn(Optional.of(checking));
    when(accounts.findByIdAndUserId(2L, USER_ID)).thenReturn(Optional.of(card));
    when(categories.findByIdAndUserId(10L, USER_ID)).thenReturn(Optional.of(expenseCategory));
  }

  @Test
  void compraAVistaDentroDaCapacidadeRetornaSafe() {
    stubEmptyBudget();
    stubCashflow(YearMonth.of(2026, 11), 6, new BigDecimal("5000.00"));
    stubDashboard(
        YearMonth.of(2026, 11), new BigDecimal("8000.00"), new BigDecimal("2000.00"), 25.0);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("500.00"),
                1,
                1L,
                10L,
                LocalDate.of(2026, 11, 10),
                null,
                "Fone de ouvido"));

    assertThat(result.verdict()).isEqualTo(SimulationVerdict.SAFE);
    assertThat(result.cardLimitImpact()).isNull();
    assertThat(result.budgetImpact()).isNull();
    assertThat(result.installments()).hasSize(1);
    assertThat(result.installments().getFirst().dueDate()).isEqualTo(LocalDate.of(2026, 11, 10));
    assertThat(result.cashflowImpact().affectsBalance()).isTrue();
    assertThat(result.cashflowImpact().goesNegative()).isFalse();
    assertThat(result.cashflowImpact().lowestBalanceAfter())
        .isEqualByComparingTo(new BigDecimal("4500.00"));
    assertThat(result.incomeCommitmentImpact().ratioAfter()).isEqualTo(31.3);
    assertThat(result.incomeCommitmentImpact().verdict()).isEqualTo(SimulationVerdict.SAFE);
  }

  @Test
  void cartaoComLimiteWarningGeraCautionEParcelasRespeitamFechamento() {
    stubEmptyBudget();
    // Compra dia 11 (após fechamento dia 10) -> 1ª fatura vence em dez/17.
    when(cardLimitCalculator.usedLimit(USER_ID, 2L)).thenReturn(new BigDecimal("1000.00"));
    stubCashflow(YearMonth.of(2026, 11), 6, new BigDecimal("5000.00"));
    stubDashboard(
        YearMonth.of(2026, 12), new BigDecimal("8000.00"), new BigDecimal("1000.00"), 12.5);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("700.00"), 3, 2L, 10L, LocalDate.of(2026, 11, 11), null, "Monitor"));

    // 1000 + 700 = 1700 / 2000 = 85% -> WARNING -> CAUTION
    assertThat(result.verdict()).isEqualTo(SimulationVerdict.CAUTION);
    assertThat(result.cardLimitImpact()).isNotNull();
    assertThat(result.cardLimitImpact().status()).isEqualTo(CardLimitStatus.WARNING);
    assertThat(result.cardLimitImpact().usagePercentAfter()).isEqualTo(85.0);
    assertThat(result.cardLimitImpact().availableAfter())
        .isEqualByComparingTo(new BigDecimal("300.00"));

    // 700 / 3 = 233.34 + 233.33 + 233.33 em dez/17, jan/17, fev/17
    assertThat(result.installments())
        .extracting(SimulatedInstallment::amount)
        .containsExactly(
            new BigDecimal("233.34"), new BigDecimal("233.33"), new BigDecimal("233.33"));
    assertThat(result.installments())
        .extracting(SimulatedInstallment::dueDate)
        .containsExactly(
            LocalDate.of(2026, 12, 17), LocalDate.of(2027, 1, 17), LocalDate.of(2027, 2, 17));
  }

  @Test
  void cartaoSemLimiteRetornaNoLimitENaoElevaRisco() {
    card.setCreditLimit(null);
    stubEmptyBudget();
    when(cardLimitCalculator.usedLimit(USER_ID, 2L)).thenReturn(new BigDecimal("400.00"));
    stubCashflow(YearMonth.of(2026, 11), 6, new BigDecimal("5000.00"));
    stubDashboard(
        YearMonth.of(2026, 11), new BigDecimal("8000.00"), new BigDecimal("1000.00"), 12.5);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("300.00"), 1, 2L, 10L, LocalDate.of(2026, 11, 5), null, "Livro"));

    assertThat(result.verdict()).isEqualTo(SimulationVerdict.SAFE);
    assertThat(result.cardLimitImpact().status()).isEqualTo(CardLimitStatus.NO_LIMIT);
    assertThat(result.cardLimitImpact().creditLimit()).isNull();
    assertThat(result.cardLimitImpact().usagePercentAfter()).isNull();
    assertThat(result.alerts()).extracting(SimulationAlert::code).contains("CARD_NO_LIMIT");
  }

  @Test
  void cartaoExcedendoLimiteGeraRisk() {
    stubEmptyBudget();
    when(cardLimitCalculator.usedLimit(USER_ID, 2L)).thenReturn(new BigDecimal("1500.00"));
    stubCashflow(YearMonth.of(2026, 11), 6, new BigDecimal("10000.00"));
    stubDashboard(
        YearMonth.of(2026, 11), new BigDecimal("10000.00"), new BigDecimal("1000.00"), 10.0);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("600.00"), 1, 2L, 10L, LocalDate.of(2026, 11, 5), null, "Celular"));

    assertThat(result.verdict()).isEqualTo(SimulationVerdict.RISK);
    assertThat(result.cardLimitImpact().status()).isEqualTo(CardLimitStatus.EXCEEDED);
    assertThat(result.alerts()).extracting(SimulationAlert::code).contains("CARD_LIMIT_EXCEEDED");
  }

  @Test
  void contaForaDoSaldoGeralNaoSubtraiDoFluxoMasAvaliaOrcamentoEComprometimento() {
    checking.setIncludeInBalance(false);
    YearMonth nov = YearMonth.of(2026, 11);
    BudgetService.CategoryBudgetItem item =
        new BudgetService.CategoryBudgetItem(
            10L,
            "Eletrônicos",
            "#00b4d8",
            new BigDecimal("1000.00"),
            new BigDecimal("600.00"),
            new BigDecimal("400.00"),
            60.0,
            BudgetStatus.OK,
            BudgetScope.DEFAULT,
            true,
            new BigDecimal("1000.00"),
            null);
    when(budgetService.summary(USER_ID, nov))
        .thenReturn(
            new BudgetService.BudgetsSummary(
                nov,
                new BigDecimal("1000.00"),
                new BigDecimal("600.00"),
                new BigDecimal("400.00"),
                60.0,
                BudgetStatus.OK,
                List.of(item)));
    stubCashflow(nov, 6, new BigDecimal("100.00"));
    stubDashboard(nov, new BigDecimal("5000.00"), new BigDecimal("1000.00"), 20.0);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("500.00"), 1, 1L, 10L, LocalDate.of(2026, 11, 10), null, "Câmera"));

    // Fluxo de caixa não fica negativo porque a conta tem includeInBalance=false
    assertThat(result.cashflowImpact().affectsBalance()).isFalse();
    assertThat(result.cashflowImpact().goesNegative()).isFalse();
    assertThat(result.cashflowImpact().lowestBalanceAfter())
        .isEqualByComparingTo(new BigDecimal("100.00"));
    // Mas o orçamento foi estourado (600 + 500 > 1000) -> RISK
    assertThat(result.budgetImpact()).isNotNull();
    assertThat(result.budgetImpact().worstStatus()).isEqualTo(BudgetStatus.EXCEEDED);
    assertThat(result.verdict()).isEqualTo(SimulationVerdict.RISK);
    assertThat(result.alerts())
        .extracting(SimulationAlert::code)
        .contains("CASHFLOW_EXCLUDED_ACCOUNT", "BUDGET_EXCEEDED");
  }

  @Test
  void semReceitaComprometimentoRetornaNullENaoElevaSozinho() {
    stubEmptyBudget();
    stubCashflow(YearMonth.of(2026, 11), 6, new BigDecimal("5000.00"));
    stubDashboard(YearMonth.of(2026, 11), BigDecimal.ZERO, new BigDecimal("500.00"), null);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("200.00"), 1, 1L, 10L, LocalDate.of(2026, 11, 10), null, "Mouse"));

    assertThat(result.incomeCommitmentImpact().ratioBefore()).isNull();
    assertThat(result.incomeCommitmentImpact().ratioAfter()).isNull();
    assertThat(result.incomeCommitmentImpact().verdict()).isEqualTo(SimulationVerdict.SAFE);
    assertThat(result.verdict()).isEqualTo(SimulationVerdict.SAFE);
    assertThat(result.alerts()).extracting(SimulationAlert::code).contains("NO_INCOME_DATA");
  }

  @Test
  void comprometimentoDeRendaRespeitaLimiares50E70PorCento() {
    stubEmptyBudget();
    stubCashflow(YearMonth.of(2026, 11), 6, new BigDecimal("10000.00"));
    stubDashboard(
        YearMonth.of(2026, 11), new BigDecimal("1000.00"), new BigDecimal("400.00"), 40.0);

    // 400 + 200 = 600 / 1000 = 60% -> CAUTION
    PurchaseSimulationResult caution =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("200.00"), 1, 1L, 10L, LocalDate.of(2026, 11, 10), null, null));
    assertThat(caution.incomeCommitmentImpact().verdict()).isEqualTo(SimulationVerdict.CAUTION);
    assertThat(caution.verdict()).isEqualTo(SimulationVerdict.CAUTION);

    // 400 + 350 = 750 / 1000 = 75% -> RISK
    PurchaseSimulationResult risk =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("350.00"), 1, 1L, 10L, LocalDate.of(2026, 11, 10), null, null));
    assertThat(risk.incomeCommitmentImpact().verdict()).isEqualTo(SimulationVerdict.RISK);
    assertThat(risk.verdict()).isEqualTo(SimulationVerdict.RISK);
  }

  @Test
  void fluxoDeCaixaNegativoGeraRiskComPrimeiroMesNegativo() {
    stubEmptyBudget();
    stubCashflow(YearMonth.of(2026, 11), 6, new BigDecimal("300.00"));
    stubDashboard(
        YearMonth.of(2026, 11), new BigDecimal("5000.00"), new BigDecimal("500.00"), 10.0);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("500.00"), 1, 1L, 10L, LocalDate.of(2026, 11, 10), null, "TV"));

    assertThat(result.cashflowImpact().goesNegative()).isTrue();
    assertThat(result.cashflowImpact().firstNegativeMonth()).isEqualTo(YearMonth.of(2026, 11));
    assertThat(result.cashflowImpact().lowestBalanceAfter())
        .isEqualByComparingTo(new BigDecimal("-200.00"));
    assertThat(result.verdict()).isEqualTo(SimulationVerdict.RISK);
  }

  @Test
  void compra24xNoCartaoVirandoOMesLimitaProjecaoEm24Meses() {
    stubEmptyBudget();
    when(cardLimitCalculator.usedLimit(USER_ID, 2L)).thenReturn(BigDecimal.ZERO);
    stubCashflow(YearMonth.of(2026, 11), 24, new BigDecimal("5000.00"));
    stubDashboard(
        YearMonth.of(2026, 12), new BigDecimal("8000.00"), new BigDecimal("1000.00"), 12.5);

    PurchaseSimulationResult result =
        service.simulate(
            USER_ID,
            new PurchaseSimulationInput(
                new BigDecimal("480.00"),
                24,
                2L,
                10L,
                LocalDate.of(2026, 11, 11),
                null,
                "Curso 24x"));

    assertThat(result.installments()).hasSize(24);
    assertThat(result.installments().getFirst().referenceMonth()).isEqualTo(YearMonth.of(2026, 12));
    assertThat(result.installments().getLast().referenceMonth()).isEqualTo(YearMonth.of(2028, 11));
    assertThat(result.cashflowImpact().monthsCount()).isEqualTo(24);
    assertThat(result.cashflowImpact().months()).hasSize(24);
  }

  @Test
  void recusaContaInativaECategoriaDeReceita() throws Exception {
    checking.setActive(false);
    assertThatThrownBy(
            () ->
                service.simulate(
                    USER_ID,
                    new PurchaseSimulationInput(
                        new BigDecimal("100.00"), 1, 1L, 10L, null, null, null)))
        .isInstanceOf(ApiException.class)
        .extracting(e -> ((ApiException) e).code())
        .isEqualTo(ErrorCode.VALIDATION_ERROR);

    checking.setActive(true);
    Category income = new Category(USER_ID, "Salário", CategoryType.INCOME, "#10b981");
    setId(income, 11L);
    when(categories.findByIdAndUserId(11L, USER_ID)).thenReturn(Optional.of(income));

    assertThatThrownBy(
            () ->
                service.simulate(
                    USER_ID,
                    new PurchaseSimulationInput(
                        new BigDecimal("100.00"), 1, 1L, 11L, null, null, null)))
        .isInstanceOf(ApiException.class)
        .extracting(e -> ((ApiException) e).code())
        .isEqualTo(ErrorCode.VALIDATION_ERROR);
  }

  @Test
  void todosOsDtosOcultamValoresEmToString() {
    assertThat(
            new PurchaseSimulationInput(new BigDecimal("100.00"), 1, 1L, 10L, null, null, "x")
                .toString())
        .isEqualTo("PurchaseSimulationInput[REDACTED]");
    assertThat(new SimulationAlert(SimulationVerdict.SAFE, "A", "msg").toString())
        .isEqualTo("SimulationAlert[REDACTED]");
    assertThat(
            new SimulatedInstallment(
                    1, new BigDecimal("10.00"), LocalDate.of(2026, 11, 10), YearMonth.of(2026, 11))
                .toString())
        .isEqualTo("SimulatedInstallment[REDACTED]");
    assertThat(
            new CardLimitImpact(
                    1L,
                    "Card",
                    new BigDecimal("1000.00"),
                    BigDecimal.ZERO,
                    BigDecimal.TEN,
                    new BigDecimal("1000.00"),
                    new BigDecimal("990.00"),
                    0.0,
                    1.0,
                    CardLimitStatus.OK)
                .toString())
        .isEqualTo("CardLimitImpact[REDACTED]");
    assertThat(
            new BudgetMonthImpact(
                    YearMonth.of(2026, 11),
                    BigDecimal.TEN,
                    BigDecimal.ZERO,
                    BigDecimal.ONE,
                    BigDecimal.TEN,
                    0.0,
                    10.0,
                    BudgetStatus.OK,
                    BudgetStatus.OK)
                .toString())
        .isEqualTo("BudgetMonthImpact[REDACTED]");
    assertThat(new BudgetImpact(1L, "Cat", BudgetStatus.OK, List.of()).toString())
        .isEqualTo("BudgetImpact[REDACTED]");
    assertThat(
            new CashflowMonthImpact(
                    YearMonth.of(2026, 11), BigDecimal.TEN, BigDecimal.TEN, BigDecimal.ZERO)
                .toString())
        .isEqualTo("CashflowMonthImpact[REDACTED]");
    assertThat(
            new CashflowImpact(
                    true,
                    6,
                    BigDecimal.TEN,
                    BigDecimal.ZERO,
                    YearMonth.of(2026, 11),
                    false,
                    null,
                    List.of())
                .toString())
        .isEqualTo("CashflowImpact[REDACTED]");
    assertThat(
            new IncomeCommitmentImpact(
                    YearMonth.of(2026, 11),
                    BigDecimal.TEN,
                    BigDecimal.ZERO,
                    BigDecimal.ONE,
                    BigDecimal.TEN,
                    BigDecimal.TEN,
                    0.0,
                    10.0,
                    SimulationVerdict.SAFE)
                .toString())
        .isEqualTo("IncomeCommitmentImpact[REDACTED]");
    assertThat(
            new PurchaseSimulationResult(
                    SimulationVerdict.SAFE, "ok", List.of(), List.of(), null, null, null, null)
                .toString())
        .isEqualTo("PurchaseSimulationResult[REDACTED]");
  }

  private void stubEmptyBudget() {
    when(budgetService.summary(eq(USER_ID), any(YearMonth.class)))
        .thenAnswer(
            inv -> {
              YearMonth ym = inv.getArgument(1);
              return new BudgetService.BudgetsSummary(
                  ym,
                  BigDecimal.ZERO,
                  BigDecimal.ZERO,
                  BigDecimal.ZERO,
                  0.0,
                  BudgetStatus.OK,
                  List.of());
            });
  }

  private void stubCashflow(YearMonth from, int count, BigDecimal endBalance) {
    when(cashflowService.cashflow(eq(USER_ID), any(YearMonth.class), anyInt()))
        .thenAnswer(
            inv -> {
              YearMonth start = inv.getArgument(1);
              int months = inv.getArgument(2);
              return java.util.stream.IntStream.range(0, months)
                  .mapToObj(
                      i ->
                          new CashflowService.Month(
                              start.plusMonths(i),
                              BigDecimal.ZERO,
                              BigDecimal.ZERO,
                              BigDecimal.ZERO,
                              endBalance,
                              endBalance,
                              BigDecimal.ZERO,
                              BigDecimal.ZERO))
                  .toList();
            });
  }

  private void stubDashboard(
      YearMonth month, BigDecimal totalIncome, BigDecimal committed, Double ratio) {
    DashboardService.IncomeCommitment ic =
        new DashboardService.IncomeCommitment(
            committed,
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            committed,
            totalIncome.subtract(committed),
            ratio,
            null);
    DashboardService.Dashboard dash =
        new DashboardService.Dashboard(
            month,
            committed,
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            totalIncome,
            totalIncome,
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            ic,
            null);
    when(dashboardService.dashboard(USER_ID, month)).thenReturn(dash);
  }

  private static void setId(Object entity, long id) throws Exception {
    Field f = entity.getClass().getDeclaredField("id");
    f.setAccessible(true);
    f.set(entity, id);
  }
}
