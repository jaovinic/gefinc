package com.jvtech.gefinc.simulation;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.budget.BudgetService;
import com.jvtech.gefinc.budget.BudgetStatus;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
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
import com.jvtech.gefinc.transaction.InstallmentScheduler;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Simulador stateless "Posso comprar isso?": avalia o impacto de uma compra à vista ou parcelada
 * (1x a 24x) sobre limite do cartão, orçamento mensal da categoria, fluxo de caixa projetado
 * acumulado e comprometimento de renda, sem persistir dados próprios.
 */
@Service
public class PurchaseSimulationService {

  private static final int MIN_INSTALLMENTS = 1;
  private static final int MAX_INSTALLMENTS = 24;
  private static final int MIN_PROJECTION_MONTHS = 6;
  private static final int MAX_PROJECTION_MONTHS = 24;
  private static final int MIN_YEAR = 1900;
  private static final int MAX_YEAR = 2200;
  private static final BigDecimal HUNDRED = new BigDecimal("100");
  private static final BigDecimal CARD_WARNING_THRESHOLD = new BigDecimal("80");
  private static final double INCOME_CAUTION_THRESHOLD = 50.0;
  private static final double INCOME_RISK_THRESHOLD = 70.0;

  private final AccountRepository accounts;
  private final CategoryRepository categories;
  private final CardLimitCalculator cardLimitCalculator;
  private final BudgetService budgetService;
  private final CashflowService cashflowService;
  private final DashboardService dashboardService;
  private final Clock clock;

  public PurchaseSimulationService(
      AccountRepository accounts,
      CategoryRepository categories,
      CardLimitCalculator cardLimitCalculator,
      BudgetService budgetService,
      CashflowService cashflowService,
      DashboardService dashboardService,
      Clock clock) {
    this.accounts = accounts;
    this.categories = categories;
    this.cardLimitCalculator = cardLimitCalculator;
    this.budgetService = budgetService;
    this.cashflowService = cashflowService;
    this.dashboardService = dashboardService;
    this.clock = clock;
  }

  /**
   * Executa a simulação de compra sem criar ou alterar registros próprios. Usa
   * {@code @Transactional} (sem {@code readOnly = true}) porque {@link CashflowService#cashflow} e
   * {@link DashboardService#dashboard} invocam {@code incomeSettlement.settleDue(userId)}.
   */
  @Transactional
  public PurchaseSimulationResult simulate(long userId, PurchaseSimulationInput input) {
    BigDecimal amount = validateAmount(input.amount());
    int installmentsCount = validateInstallments(input.installments(), amount);
    Account account = requireActiveAccount(userId, input.accountId());
    Category category = requireExpenseCategory(userId, input.categoryId());

    LocalDate today = LocalDate.now(clock);
    LocalDate purchaseDate = input.purchaseDate() != null ? input.purchaseDate() : today;
    requireSupportedDate(purchaseDate, "purchaseDate");
    LocalDate firstDueDate = input.firstDueDate();
    if (firstDueDate != null) {
      requireSupportedDate(firstDueDate, "firstDueDate");
    }

    List<SimulatedInstallment> schedule =
        buildSchedule(account, purchaseDate, firstDueDate, amount, installmentsCount);

    Map<YearMonth, BigDecimal> addedByMonth = new LinkedHashMap<>();
    for (SimulatedInstallment inst : schedule) {
      addedByMonth.merge(inst.referenceMonth(), inst.amount(), BigDecimal::add);
    }

    List<SimulationAlert> alerts = new ArrayList<>();
    SimulationVerdict verdict = SimulationVerdict.SAFE;

    CardLimitImpact cardImpact = evaluateCardLimit(userId, account, amount, alerts);
    if (cardImpact != null) {
      if (cardImpact.status() == CardLimitStatus.EXCEEDED) {
        verdict = SimulationVerdict.worst(verdict, SimulationVerdict.RISK);
      } else if (cardImpact.status() == CardLimitStatus.WARNING) {
        verdict = SimulationVerdict.worst(verdict, SimulationVerdict.CAUTION);
      }
    }

    BudgetImpact budgetImpact = evaluateBudget(userId, category, addedByMonth, alerts);
    if (budgetImpact != null) {
      if (budgetImpact.worstStatus() == BudgetStatus.EXCEEDED) {
        verdict = SimulationVerdict.worst(verdict, SimulationVerdict.RISK);
      } else if (budgetImpact.worstStatus() == BudgetStatus.WARNING) {
        verdict = SimulationVerdict.worst(verdict, SimulationVerdict.CAUTION);
      }
    }

    CashflowImpact cashflowImpact =
        evaluateCashflow(userId, account, today, schedule, addedByMonth, alerts);
    if (cashflowImpact.affectsBalance() && cashflowImpact.goesNegative()) {
      verdict = SimulationVerdict.worst(verdict, SimulationVerdict.RISK);
    }

    YearMonth firstMonth = schedule.getFirst().referenceMonth();
    BigDecimal firstMonthAdded = addedByMonth.getOrDefault(firstMonth, BigDecimal.ZERO);
    IncomeCommitmentImpact incomeImpact =
        evaluateIncomeCommitment(userId, firstMonth, firstMonthAdded, alerts);
    verdict = SimulationVerdict.worst(verdict, incomeImpact.verdict());

    return new PurchaseSimulationResult(
        verdict,
        summaryFor(verdict),
        List.copyOf(alerts),
        schedule,
        cardImpact,
        budgetImpact,
        cashflowImpact,
        incomeImpact);
  }

  private List<SimulatedInstallment> buildSchedule(
      Account account,
      LocalDate purchaseDate,
      LocalDate firstDueDate,
      BigDecimal amount,
      int count) {
    Integer closingDay = account.isCreditCard() ? account.getClosingDay() : null;
    Integer dueDay = account.isCreditCard() ? account.getDueDay() : null;
    LocalDate effectiveFirstDue =
        account.isCreditCard() ? null : (firstDueDate != null ? firstDueDate : purchaseDate);

    return InstallmentScheduler.schedule(
            closingDay, dueDay, purchaseDate, effectiveFirstDue, amount, count)
        .stream()
        .map(
            i ->
                new SimulatedInstallment(
                    i.number(), scale(i.amount()), i.dueDate(), YearMonth.from(i.dueDate())))
        .toList();
  }

  private CardLimitImpact evaluateCardLimit(
      long userId, Account account, BigDecimal amount, List<SimulationAlert> alerts) {
    if (!account.isCreditCard()) {
      return null;
    }
    BigDecimal usedBefore = scale(cardLimitCalculator.usedLimit(userId, account.getId()));
    BigDecimal usedAfter = scale(usedBefore.add(amount));

    if (account.getCreditLimit() == null) {
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.SAFE,
              "CARD_NO_LIMIT",
              "O cartão " + account.getName() + " não tem limite cadastrado."));
      return new CardLimitImpact(
          account.getId(),
          account.getName(),
          null,
          usedBefore,
          usedAfter,
          null,
          null,
          null,
          null,
          CardLimitStatus.NO_LIMIT);
    }

    BigDecimal limit = scale(account.getCreditLimit());
    BigDecimal availableBefore = scale(limit.subtract(usedBefore));
    BigDecimal availableAfter = scale(limit.subtract(usedAfter));
    double usageBefore = computePercent(usedBefore, limit);
    double usageAfter = computePercent(usedAfter, limit);

    CardLimitStatus status;
    if (usedAfter.compareTo(limit) > 0) {
      status = CardLimitStatus.EXCEEDED;
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.RISK,
              "CARD_LIMIT_EXCEEDED",
              "A compra excede o limite do cartão " + account.getName() + "."));
    } else if (usedAfter.multiply(HUNDRED).compareTo(limit.multiply(CARD_WARNING_THRESHOLD)) >= 0) {
      status = CardLimitStatus.WARNING;
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.CAUTION,
              "CARD_LIMIT_WARNING",
              "O limite do cartão " + account.getName() + " atingirá " + usageAfter + "% de uso."));
    } else {
      status = CardLimitStatus.OK;
    }

    return new CardLimitImpact(
        account.getId(),
        account.getName(),
        limit,
        usedBefore,
        usedAfter,
        availableBefore,
        availableAfter,
        usageBefore,
        usageAfter,
        status);
  }

  private BudgetImpact evaluateBudget(
      long userId,
      Category category,
      Map<YearMonth, BigDecimal> addedByMonth,
      List<SimulationAlert> alerts) {
    List<BudgetMonthImpact> impactedMonths = new ArrayList<>();
    BudgetStatus worst = BudgetStatus.OK;

    for (Map.Entry<YearMonth, BigDecimal> entry : addedByMonth.entrySet()) {
      YearMonth month = entry.getKey();
      BigDecimal added = entry.getValue();
      BudgetService.BudgetsSummary summary = budgetService.summary(userId, month);
      BudgetService.CategoryBudgetItem item =
          summary.items().stream()
              .filter(i -> i.categoryId() == category.getId())
              .findFirst()
              .orElse(null);
      if (item == null) {
        continue;
      }

      BigDecimal limit = scale(item.limitAmount());
      BigDecimal spentBefore = scale(item.spentAmount());
      BigDecimal spentAfter = scale(spentBefore.add(added));
      BigDecimal remainingAfter = scale(limit.subtract(spentAfter));
      double usageBefore = item.usagePercent();
      double usageAfter = BudgetService.computeUsagePercent(spentAfter, limit);
      BudgetStatus statusBefore = item.status();
      BudgetStatus statusAfter = BudgetService.computeStatus(spentAfter, limit);

      worst = worstBudgetStatus(worst, statusAfter);
      impactedMonths.add(
          new BudgetMonthImpact(
              month,
              limit,
              spentBefore,
              spentAfter,
              remainingAfter,
              usageBefore,
              usageAfter,
              statusBefore,
              statusAfter));
    }

    if (impactedMonths.isEmpty()) {
      return null;
    }

    if (worst == BudgetStatus.EXCEEDED) {
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.RISK,
              "BUDGET_EXCEEDED",
              "O orçamento da categoria " + category.getName() + " será ultrapassado."));
    } else if (worst == BudgetStatus.WARNING) {
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.CAUTION,
              "BUDGET_WARNING",
              "O orçamento da categoria " + category.getName() + " ficará acima de 80%."));
    }

    return new BudgetImpact(
        category.getId(), category.getName(), worst, List.copyOf(impactedMonths));
  }

  private CashflowImpact evaluateCashflow(
      long userId,
      Account account,
      LocalDate today,
      List<SimulatedInstallment> schedule,
      Map<YearMonth, BigDecimal> addedByMonth,
      List<SimulationAlert> alerts) {
    boolean affectsBalance = accountAffectsBalance(userId, account);
    YearMonth currentMonth = YearMonth.from(today);
    YearMonth firstInstallmentMonth = schedule.getFirst().referenceMonth();
    YearMonth lastInstallmentMonth = schedule.getLast().referenceMonth();

    YearMonth from =
        firstInstallmentMonth.isBefore(currentMonth) ? firstInstallmentMonth : currentMonth;
    long needed = ChronoUnit.MONTHS.between(from, lastInstallmentMonth) + 1;
    int monthsCount =
        (int) Math.min(MAX_PROJECTION_MONTHS, Math.max(MIN_PROJECTION_MONTHS, needed));

    List<CashflowService.Month> baseline = cashflowService.cashflow(userId, from, monthsCount);
    List<CashflowMonthImpact> months = new ArrayList<>(baseline.size());

    BigDecimal cumulativeAdded = BigDecimal.ZERO;
    BigDecimal lowestBefore = null;
    BigDecimal lowestAfter = null;
    YearMonth lowestMonthAfter = null;
    YearMonth firstNegativeMonth = null;

    for (CashflowService.Month m : baseline) {
      BigDecimal added = scale(addedByMonth.getOrDefault(m.month(), BigDecimal.ZERO));
      if (affectsBalance) {
        cumulativeAdded = cumulativeAdded.add(added);
      }
      BigDecimal before = scale(m.projectedEndBalance());
      BigDecimal after = affectsBalance ? scale(before.subtract(cumulativeAdded)) : before;

      if (lowestBefore == null || before.compareTo(lowestBefore) < 0) {
        lowestBefore = before;
      }
      if (lowestAfter == null || after.compareTo(lowestAfter) < 0) {
        lowestAfter = after;
        lowestMonthAfter = m.month();
      }
      if (firstNegativeMonth == null && after.signum() < 0) {
        firstNegativeMonth = m.month();
      }

      months.add(new CashflowMonthImpact(m.month(), added, before, after));
    }

    boolean goesNegative = affectsBalance && lowestAfter != null && lowestAfter.signum() < 0;
    if (!affectsBalance) {
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.SAFE,
              "CASHFLOW_EXCLUDED_ACCOUNT",
              "A conta "
                  + account.getName()
                  + " não entra no Saldo Geral, portanto o saldo projetado não é alterado."));
    } else if (goesNegative) {
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.RISK,
              "CASHFLOW_NEGATIVE",
              "O saldo projetado ficará negativo a partir de " + firstNegativeMonth + "."));
    }

    return new CashflowImpact(
        affectsBalance,
        months.size(),
        lowestBefore != null ? lowestBefore : scale(BigDecimal.ZERO),
        lowestAfter != null ? lowestAfter : scale(BigDecimal.ZERO),
        lowestMonthAfter != null ? lowestMonthAfter : from,
        goesNegative,
        goesNegative ? firstNegativeMonth : null,
        List.copyOf(months));
  }

  private IncomeCommitmentImpact evaluateIncomeCommitment(
      long userId, YearMonth month, BigDecimal addedInMonth, List<SimulationAlert> alerts) {
    DashboardService.Dashboard dashboard = dashboardService.dashboard(userId, month);
    BigDecimal totalIncome = scale(dashboard.totalIncome());
    BigDecimal committedBefore = scale(dashboard.incomeCommitment().committedAmount());
    BigDecimal committedAfter = scale(committedBefore.add(addedInMonth));
    BigDecimal freeMarginBefore = scale(dashboard.incomeCommitment().freeMargin());
    BigDecimal freeMarginAfter = scale(totalIncome.subtract(committedAfter));
    Double ratioBefore = dashboard.incomeCommitment().commitmentRatio();
    Double ratioAfter =
        totalIncome.signum() > 0 ? computePercent(committedAfter, totalIncome) : null;

    SimulationVerdict verdict;
    if (ratioAfter == null) {
      verdict = SimulationVerdict.SAFE;
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.SAFE,
              "NO_INCOME_DATA",
              "Sem receitas previstas em " + month + " para calcular o comprometimento de renda."));
    } else if (ratioAfter > INCOME_RISK_THRESHOLD) {
      verdict = SimulationVerdict.RISK;
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.RISK,
              "INCOME_COMMITMENT_HIGH",
              "O comprometimento de renda subirá para " + ratioAfter + "% (acima de 70%)."));
    } else if (ratioAfter > INCOME_CAUTION_THRESHOLD) {
      verdict = SimulationVerdict.CAUTION;
      alerts.add(
          new SimulationAlert(
              SimulationVerdict.CAUTION,
              "INCOME_COMMITMENT_MODERATE",
              "O comprometimento de renda subirá para " + ratioAfter + "% (acima de 50%)."));
    } else {
      verdict = SimulationVerdict.SAFE;
    }

    return new IncomeCommitmentImpact(
        month,
        totalIncome,
        committedBefore,
        committedAfter,
        freeMarginBefore,
        freeMarginAfter,
        ratioBefore,
        ratioAfter,
        verdict);
  }

  private boolean accountAffectsBalance(long userId, Account account) {
    if (account.holdsBalance()) {
      return account.isActive() && account.isIncludeInBalance();
    }
    if (account.isCreditCard()) {
      Long bankId = account.getBankAccountId();
      if (bankId == null) {
        return true;
      }
      return accounts
          .findByIdAndUserId(bankId, userId)
          .map(bank -> bank.isActive() && bank.isIncludeInBalance())
          .orElse(true);
    }
    return true;
  }

  private Account requireActiveAccount(long userId, Long accountId) {
    if (accountId == null) {
      throw ApiException.validation("Informe a conta.")
          .withFieldError("accountId", "Informe a conta.");
    }
    Account account =
        accounts
            .findByIdAndUserId(accountId, userId)
            .orElseThrow(() -> ApiException.notFound("Conta não encontrada."));
    if (!account.isActive()) {
      throw ApiException.validation("A conta informada está inativa.")
          .withFieldError("accountId", "A conta informada está inativa.");
    }
    return account;
  }

  private Category requireExpenseCategory(long userId, Long categoryId) {
    if (categoryId == null) {
      throw ApiException.validation("Informe a categoria.")
          .withFieldError("categoryId", "Informe a categoria.");
    }
    Category category =
        categories
            .findByIdAndUserId(categoryId, userId)
            .orElseThrow(() -> ApiException.notFound("Categoria não encontrada."));
    if (category.getType() != CategoryType.EXPENSE) {
      throw ApiException.validation("A simulação aceita apenas categorias de despesa.")
          .withFieldError("categoryId", "A simulação aceita apenas categorias de despesa.");
    }
    return category;
  }

  private static BigDecimal validateAmount(BigDecimal amount) {
    if (amount == null || amount.signum() <= 0) {
      throw ApiException.validation("Informe um valor maior que zero.")
          .withFieldError("amount", "Informe um valor maior que zero.");
    }
    return scale(amount);
  }

  private static int validateInstallments(Integer installments, BigDecimal amount) {
    int count = installments != null ? installments : 1;
    if (count < MIN_INSTALLMENTS || count > MAX_INSTALLMENTS) {
      throw ApiException.validation("A quantidade de parcelas deve estar entre 1 e 24.")
          .withFieldError("installments", "A quantidade de parcelas deve estar entre 1 e 24.");
    }
    long cents = amount.movePointRight(2).longValueExact();
    if (cents < count) {
      throw ApiException.validation(
              "O valor total não pode ser dividido em " + count + " parcelas.")
          .withFieldError(
              "installments", "O valor total não pode ser dividido em " + count + " parcelas.");
    }
    return count;
  }

  private static void requireSupportedDate(LocalDate date, String field) {
    if (date.getYear() < MIN_YEAR || date.getYear() > MAX_YEAR) {
      throw ApiException.validation("A data deve estar entre os anos 1900 e 2200.")
          .withFieldError(field, "A data deve estar entre os anos 1900 e 2200.");
    }
  }

  private static BudgetStatus worstBudgetStatus(BudgetStatus a, BudgetStatus b) {
    if (a == BudgetStatus.EXCEEDED || b == BudgetStatus.EXCEEDED) {
      return BudgetStatus.EXCEEDED;
    }
    if (a == BudgetStatus.WARNING || b == BudgetStatus.WARNING) {
      return BudgetStatus.WARNING;
    }
    return BudgetStatus.OK;
  }

  private static double computePercent(BigDecimal part, BigDecimal total) {
    if (total == null || total.signum() <= 0) {
      return 0.0;
    }
    return part.multiply(HUNDRED).divide(total, 1, RoundingMode.HALF_UP).doubleValue();
  }

  private static String summaryFor(SimulationVerdict verdict) {
    return switch (verdict) {
      case SAFE -> "Compra dentro da sua capacidade financeira.";
      case CAUTION -> "Compra possível, mas exige atenção.";
      case RISK -> "Compra de alto risco para suas finanças.";
    };
  }

  private static BigDecimal scale(BigDecimal value) {
    return value.setScale(2, RoundingMode.HALF_UP);
  }
}
