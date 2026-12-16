package com.jvtech.gefinc.goal;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.goal.GoalDtos.DashboardGoalItem;
import com.jvtech.gefinc.goal.GoalDtos.DashboardGoalsSummary;
import com.jvtech.gefinc.goal.GoalDtos.GoalAutoContributionInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalAutoContributionResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalContributionInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalContributionResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalPatch;
import com.jvtech.gefinc.goal.GoalDtos.GoalResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalsSummaryResponse;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GoalService {

  private static final String GOAL_NOT_FOUND = GoalLedger.GOAL_NOT_FOUND;
  private static final LocalDate MIN_DATE = LocalDate.of(1900, 1, 1);
  private static final LocalDate MAX_DATE = LocalDate.of(2200, 12, 31);
  private static final String DATE_RANGE_MESSAGE = "A data deve estar entre os anos 1900 e 2200.";
  private static final int DASHBOARD_TOP_LIMIT = 3;

  /**
   * Total da meta e a parte dele que nunca saiu de uma conta (saldo inicial ainda não resgatado).
   */
  private record GoalTotals(BigDecimal current, BigDecimal external) {
    static final GoalTotals ZERO = new GoalTotals(BigDecimal.ZERO, BigDecimal.ZERO);
  }

  private final FinancialGoalRepository goals;
  private final GoalContributionRepository contributions;
  private final AccountRepository accounts;
  private final GoalLedger ledger;
  private final GoalAutoContributionService autoContributions;
  private final Clock clock;

  GoalService(
      FinancialGoalRepository goals,
      GoalContributionRepository contributions,
      AccountRepository accounts,
      GoalLedger ledger,
      GoalAutoContributionService autoContributions,
      Clock clock) {
    this.goals = goals;
    this.contributions = contributions;
    this.accounts = accounts;
    this.ledger = ledger;
    this.autoContributions = autoContributions;
    this.clock = clock;
  }

  @Transactional(readOnly = true)
  public GoalsSummaryResponse list(long userId, GoalStatus statusFilter) {
    List<FinancialGoal> allGoals = goals.findAllOfUser(userId);
    if (allGoals.isEmpty()) {
      return new GoalsSummaryResponse(
          0,
          GoalCalculator.scale(BigDecimal.ZERO),
          GoalCalculator.scale(BigDecimal.ZERO),
          GoalCalculator.scale(BigDecimal.ZERO),
          0.0,
          List.of(),
          List.of());
    }

    List<Long> allIds = allGoals.stream().map(FinancialGoal::getId).toList();
    Map<Long, GoalTotals> totalsByGoal = loadTotals(userId, allIds);
    Map<Long, GoalAutoContributionResponse> autoByGoal = autoContributions.viewsOf(userId, allIds);
    LocalDate today = LocalDate.now(clock);

    int activeCount = 0;
    BigDecimal totalTarget = BigDecimal.ZERO;
    BigDecimal totalSaved = BigDecimal.ZERO;
    BigDecimal totalRemaining = BigDecimal.ZERO;
    List<GoalResponse> items = new java.util.ArrayList<>();

    for (FinancialGoal goal : allGoals) {
      GoalTotals totals = totalsByGoal.getOrDefault(goal.getId(), GoalTotals.ZERO);
      GoalCalculator.Projection projection =
          GoalCalculator.project(
              goal.getTargetAmount(),
              totals.current(),
              goal.getTargetDate(),
              goal.getStatus(),
              goal.getCreatedAt(),
              today);
      if (goal.getStatus() == GoalStatus.ACTIVE) {
        activeCount++;
        totalTarget = totalTarget.add(goal.getTargetAmount());
        totalSaved = totalSaved.add(projection.currentAmount());
        totalRemaining = totalRemaining.add(projection.remainingAmount());
      }
      if (statusFilter == null || goal.getStatus() == statusFilter) {
        items.add(toResponse(goal, projection, totals.external(), autoByGoal.get(goal.getId())));
      }
    }

    return new GoalsSummaryResponse(
        activeCount,
        GoalCalculator.scale(totalTarget),
        GoalCalculator.scale(totalSaved),
        GoalCalculator.scale(totalRemaining),
        GoalCalculator.progressPercent(totalSaved, totalTarget),
        items,
        autoContributions.skippedOf(userId));
  }

  @Transactional
  public GoalResponse create(long userId, GoalInput input) {
    String name = requireName(input.name());
    LocalDate today = LocalDate.now(clock);
    if (input.targetDate() != null) {
      validateDate(input.targetDate(), "targetDate");
      requireNotPast(input.targetDate(), today);
    }
    String colorHex = normalizeColor(input.colorHex());
    Instant now = clock.instant();

    FinancialGoal goal =
        goals.saveAndFlush(
            new FinancialGoal(
                userId,
                name,
                input.targetAmount(),
                input.targetDate(),
                input.icon(),
                colorHex,
                now));

    // O saldo inicial é o único valor que entra na meta sem sair de uma conta.
    BigDecimal current = BigDecimal.ZERO;
    if (input.initialAmount() != null && input.initialAmount().signum() > 0) {
      contributions.saveAndFlush(
          new GoalContribution(
              goal.getId(),
              userId,
              input.initialAmount(),
              today,
              "Saldo inicial",
              GoalFunding.EXTERNAL,
              null,
              GoalContributionOrigin.INITIAL,
              now));
      current = input.initialAmount();
    }

    GoalCalculator.Projection projection =
        GoalCalculator.project(
            goal.getTargetAmount(),
            current,
            goal.getTargetDate(),
            goal.getStatus(),
            goal.getCreatedAt(),
            today);
    return toResponse(goal, projection, GoalCalculator.scale(current), null);
  }

  @Transactional
  public GoalResponse patch(long userId, long goalId, GoalPatch input) {
    FinancialGoal goal =
        goals
            .findForUpdate(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND));
    if (goal.getVersion() != input.version()) {
      throw new ApiException(
          ErrorCode.STALE_VERSION,
          "A meta foi alterada em outro lugar. Recarregue e tente novamente.");
    }

    Instant now = clock.instant();
    LocalDate today = LocalDate.now(clock);
    if (input.name() != null) {
      goal.rename(requireName(input.name()), now);
    }
    if (input.targetAmount() != null) {
      goal.changeTargetAmount(input.targetAmount(), now);
    }
    if (Boolean.TRUE.equals(input.clearTargetDate())) {
      goal.changeTargetDate(null, now);
    } else if (input.targetDate() != null) {
      validateDate(input.targetDate(), "targetDate");
      // A tela reenvia o prazo em toda edição: só um prazo alterado precisa ser de hoje em diante.
      if (!input.targetDate().equals(goal.getTargetDate())) {
        requireNotPast(input.targetDate(), today);
      }
      goal.changeTargetDate(input.targetDate(), now);
    }

    if (input.icon() != null) {
      goal.changeIcon(input.icon(), now);
    }
    if (input.colorHex() != null) {
      goal.changeColor(input.colorHex().isEmpty() ? null : normalizeColor(input.colorHex()), now);
    }
    if (input.status() != null) {
      goal.changeStatus(input.status(), now);
      if (input.status() != GoalStatus.ACTIVE) {
        autoContributions.turnOff(userId, goalId);
      }
    }

    return responseOf(userId, goals.saveAndFlush(goal));
  }

  /** Grava o aporte automático e devolve a meta já com o resultado da tentativa de hoje. */
  @Transactional
  public GoalResponse saveAutoContribution(
      long userId, long goalId, GoalAutoContributionInput input) {
    autoContributions.save(userId, goalId, input);
    return responseOf(
        userId,
        goals
            .findByIdAndUserId(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND)));
  }

  public void removeAutoContribution(long userId, long goalId) {
    autoContributions.remove(userId, goalId);
  }

  public void dismissSkippedContributions(long userId, long goalId, Object through) {
    autoContributions.dismissSkipped(userId, goalId, through);
  }

  /**
   * Exclusão lógica: só uma meta zerada. O histórico de saldos permanece (as movimentações ficam na
   * razão), por isso o dinheiro precisa ser resgatado antes.
   */
  @Transactional
  public void delete(long userId, long goalId) {
    FinancialGoal goal =
        goals
            .findForUpdate(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND));
    BigDecimal current = contributions.sumByGoal(userId, goalId);
    if (current.signum() != 0) {
      String advice =
          goal.getStatus() == GoalStatus.ACTIVE
              ? "Resgate o valor antes de excluí-la."
              : "Reative a meta, resgate o valor e então exclua.";
      throw new ApiException(
              ErrorCode.GOAL_HAS_BALANCE,
              "Esta meta ainda tem " + GoalLedger.formatMoney(current) + " guardados. " + advice)
          .with("currentAmount", GoalCalculator.scale(current).toPlainString());
    }
    autoContributions.discard(userId, goalId);
    goal.markDeleted(clock.instant());
    goals.saveAndFlush(goal);
  }

  @Transactional(readOnly = true)
  public List<GoalContributionResponse> listContributions(long userId, long goalId) {
    if (goals.findByIdAndUserId(goalId, userId).isEmpty()) {
      throw ApiException.notFound(GOAL_NOT_FOUND);
    }
    List<GoalContribution> list = contributions.findAllOfGoal(userId, goalId);
    Map<Long, String> names =
        list.stream().anyMatch(c -> c.getAccountId() != null)
            ? accounts.findAllOfUser(userId).stream()
                .collect(Collectors.toMap(Account::getId, Account::getName))
            : Map.of();
    return list.stream()
        .map(
            c ->
                toContributionResponse(
                    c, c.getAccountId() == null ? null : names.get(c.getAccountId())))
        .toList();
  }

  public GoalContributionResponse addContribution(
      long userId, long goalId, GoalContributionInput input) {
    GoalLedger.Posted posted = ledger.contribute(userId, goalId, input);
    return toContributionResponse(posted.contribution(), posted.accountName());
  }

  public void removeContribution(long userId, long goalId, long contributionId) {
    ledger.remove(userId, goalId, contributionId);
  }

  /** Resumo leve das metas ativas para o painel (no máximo 2 consultas simples). */
  @Transactional(readOnly = true)
  public DashboardGoalsSummary dashboardSummary(long userId) {
    List<FinancialGoal> active = goals.findByUserIdAndStatus(userId, GoalStatus.ACTIVE);
    if (active.isEmpty()) {
      return new DashboardGoalsSummary(
          0,
          GoalCalculator.scale(BigDecimal.ZERO),
          GoalCalculator.scale(BigDecimal.ZERO),
          0.0,
          List.of());
    }

    List<Long> ids = active.stream().map(FinancialGoal::getId).toList();
    Map<Long, GoalTotals> totalsByGoal = loadTotals(userId, ids);
    LocalDate today = LocalDate.now(clock);

    BigDecimal totalTarget = BigDecimal.ZERO;
    BigDecimal totalSaved = BigDecimal.ZERO;
    List<DashboardGoalItem> topGoals = new java.util.ArrayList<>(DASHBOARD_TOP_LIMIT);

    for (FinancialGoal goal : active) {
      BigDecimal current = totalsByGoal.getOrDefault(goal.getId(), GoalTotals.ZERO).current();
      GoalCalculator.Projection projection =
          GoalCalculator.project(
              goal.getTargetAmount(),
              current,
              goal.getTargetDate(),
              goal.getStatus(),
              goal.getCreatedAt(),
              today);
      totalTarget = totalTarget.add(goal.getTargetAmount());
      totalSaved = totalSaved.add(projection.currentAmount());
      if (topGoals.size() < DASHBOARD_TOP_LIMIT) {
        topGoals.add(
            new DashboardGoalItem(
                goal.getId(),
                goal.getName(),
                goal.getIcon(),
                goal.getColorHex(),
                GoalCalculator.scale(goal.getTargetAmount()),
                projection.currentAmount(),
                projection.progressPercent(),
                goal.getTargetDate(),
                projection.paceStatus()));
      }
    }

    return new DashboardGoalsSummary(
        active.size(),
        GoalCalculator.scale(totalTarget),
        GoalCalculator.scale(totalSaved),
        GoalCalculator.progressPercent(totalSaved, totalTarget),
        topGoals);
  }

  /**
   * Total de cada meta e o saldo inicial ainda não resgatado: {@code max(0, Σ externas positivas +
   * Σ resgates)}, porque os resgates consomem primeiro o saldo inicial. Sem ordem e sem estado.
   */
  private Map<Long, GoalTotals> loadTotals(long userId, List<Long> goalIds) {
    Map<Long, GoalTotals> totals = new HashMap<>();
    if (goalIds.isEmpty()) {
      return totals;
    }
    for (Object[] row : contributions.totalsByGoalIds(userId, goalIds)) {
      BigDecimal external = ((BigDecimal) row[2]).add((BigDecimal) row[3]).max(BigDecimal.ZERO);
      totals.put((Long) row[0], new GoalTotals((BigDecimal) row[1], external));
    }
    return totals;
  }

  private static String requireName(String raw) {
    String stripped = raw == null ? "" : raw.strip();
    if (stripped.isEmpty()) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("name", "Informe o nome da meta.");
    }
    return stripped;
  }

  static void validateDate(LocalDate date, String field) {
    if (date.isBefore(MIN_DATE) || date.isAfter(MAX_DATE)) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(field, DATE_RANGE_MESSAGE);
    }
  }

  private static void requireNotPast(LocalDate date, LocalDate today) {
    if (date.isBefore(today)) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("targetDate", "O prazo não pode ser anterior a hoje.");
    }
  }

  private static String normalizeColor(String colorHex) {
    return colorHex == null ? null : colorHex.toUpperCase(Locale.ROOT);
  }

  private GoalResponse responseOf(long userId, FinancialGoal goal) {
    long goalId = goal.getId();
    GoalTotals totals = loadTotals(userId, List.of(goalId)).getOrDefault(goalId, GoalTotals.ZERO);
    GoalCalculator.Projection projection =
        GoalCalculator.project(
            goal.getTargetAmount(),
            totals.current(),
            goal.getTargetDate(),
            goal.getStatus(),
            goal.getCreatedAt(),
            LocalDate.now(clock));
    return toResponse(
        goal,
        projection,
        totals.external(),
        autoContributions.viewsOf(userId, List.of(goalId)).get(goalId));
  }

  private static GoalResponse toResponse(
      FinancialGoal goal,
      GoalCalculator.Projection projection,
      BigDecimal external,
      GoalAutoContributionResponse autoContribution) {
    return new GoalResponse(
        goal.getId(),
        goal.getName(),
        GoalCalculator.scale(goal.getTargetAmount()),
        projection.currentAmount(),
        projection.remainingAmount(),
        projection.progressPercent(),
        goal.getTargetDate(),
        goal.getIcon(),
        goal.getColorHex(),
        goal.getStatus(),
        projection.monthsRemaining(),
        projection.suggestedMonthlyContribution(),
        projection.paceStatus(),
        GoalCalculator.scale(external),
        autoContribution,
        goal.getVersion(),
        goal.getCreatedAt());
  }

  private static GoalContributionResponse toContributionResponse(
      GoalContribution c, String accountName) {
    return new GoalContributionResponse(
        c.getId(),
        c.getGoalId(),
        GoalCalculator.scale(c.getAmount()),
        c.getContributionDate(),
        c.getNote(),
        c.getAccountId(),
        accountName,
        c.getFunding(),
        c.getOrigin(),
        c.getCreatedAt());
  }
}
