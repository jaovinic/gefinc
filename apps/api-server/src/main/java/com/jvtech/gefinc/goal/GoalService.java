package com.jvtech.gefinc.goal;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.goal.GoalDtos.DashboardGoalItem;
import com.jvtech.gefinc.goal.GoalDtos.DashboardGoalsSummary;
import com.jvtech.gefinc.goal.GoalDtos.GoalContributionInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalContributionResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalPatch;
import com.jvtech.gefinc.goal.GoalDtos.GoalResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalsSummaryResponse;
import com.jvtech.gefinc.transfer.TransferDtos.TransferInput;
import com.jvtech.gefinc.transfer.TransferService;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GoalService {

  private static final String GOAL_NOT_FOUND = "Meta não encontrada.";
  private static final String ACCOUNT_NOT_FOUND = "Conta não encontrada.";
  private static final LocalDate MIN_DATE = LocalDate.of(1900, 1, 1);
  private static final LocalDate MAX_DATE = LocalDate.of(2200, 12, 31);
  private static final String DATE_RANGE_MESSAGE = "A data deve estar entre os anos 1900 e 2200.";
  private static final int MAX_TRANSFER_DESCRIPTION_LENGTH = 120;
  private static final int DASHBOARD_TOP_LIMIT = 3;

  private final FinancialGoalRepository goals;
  private final GoalContributionRepository contributions;
  private final AccountRepository accounts;
  private final TransferService transferService;
  private final Clock clock;

  GoalService(
      FinancialGoalRepository goals,
      GoalContributionRepository contributions,
      AccountRepository accounts,
      TransferService transferService,
      Clock clock) {
    this.goals = goals;
    this.contributions = contributions;
    this.accounts = accounts;
    this.transferService = transferService;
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
          List.of());
    }

    List<Long> allIds = allGoals.stream().map(FinancialGoal::getId).toList();
    Map<Long, BigDecimal> sumsByGoal = loadSums(userId, allIds);
    Map<Long, Account> linkedAccounts = loadLinkedAccounts(userId, allGoals);
    LocalDate today = LocalDate.now(clock);

    int activeCount = 0;
    BigDecimal totalTarget = BigDecimal.ZERO;
    BigDecimal totalSaved = BigDecimal.ZERO;
    BigDecimal totalRemaining = BigDecimal.ZERO;
    List<GoalResponse> items = new java.util.ArrayList<>();

    for (FinancialGoal goal : allGoals) {
      BigDecimal current = sumsByGoal.getOrDefault(goal.getId(), BigDecimal.ZERO);
      GoalCalculator.Projection projection =
          GoalCalculator.project(
              goal.getTargetAmount(),
              current,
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
        Account linked =
            goal.getLinkedAccountId() == null
                ? null
                : linkedAccounts.get(goal.getLinkedAccountId());
        items.add(toResponse(goal, projection, linked));
      }
    }

    return new GoalsSummaryResponse(
        activeCount,
        GoalCalculator.scale(totalTarget),
        GoalCalculator.scale(totalSaved),
        GoalCalculator.scale(totalRemaining),
        GoalCalculator.progressPercent(totalSaved, totalTarget),
        items);
  }

  @Transactional
  public GoalResponse create(long userId, GoalInput input) {
    String name = requireName(input.name());
    if (input.targetDate() != null) {
      validateDate(input.targetDate(), "targetDate");
    }
    Account linked =
        input.linkedAccountId() == null
            ? null
            : requireEligibleLinkedAccount(userId, input.linkedAccountId());
    String colorHex = normalizeColor(input.colorHex());
    Instant now = clock.instant();

    FinancialGoal goal =
        goals.saveAndFlush(
            new FinancialGoal(
                userId,
                name,
                input.targetAmount(),
                input.targetDate(),
                input.linkedAccountId(),
                input.icon(),
                colorHex,
                now));

    BigDecimal current = BigDecimal.ZERO;
    if (input.initialAmount() != null && input.initialAmount().signum() > 0) {
      contributions.saveAndFlush(
          new GoalContribution(
              goal.getId(),
              userId,
              input.initialAmount(),
              LocalDate.now(clock),
              "Saldo inicial",
              null,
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
            LocalDate.now(clock));
    return toResponse(goal, projection, linked);
  }

  @Transactional
  public GoalResponse patch(long userId, long goalId, GoalPatch input) {
    FinancialGoal goal =
        goals
            .findByIdAndUserId(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND));
    if (goal.getVersion() != input.version()) {
      throw new ApiException(
          ErrorCode.STALE_VERSION,
          "A meta foi alterada em outro lugar. Recarregue e tente novamente.");
    }

    Instant now = clock.instant();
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
      goal.changeTargetDate(input.targetDate(), now);
    }

    Account linked = null;
    if (Boolean.TRUE.equals(input.clearLinkedAccount())) {
      goal.changeLinkedAccount(null, now);
    } else if (input.linkedAccountId() != null) {
      if (!Objects.equals(input.linkedAccountId(), goal.getLinkedAccountId())) {
        linked = requireEligibleLinkedAccount(userId, input.linkedAccountId());
        goal.changeLinkedAccount(input.linkedAccountId(), now);
      }
    }

    if (input.icon() != null) {
      goal.changeIcon(input.icon(), now);
    }
    if (input.colorHex() != null) {
      goal.changeColor(input.colorHex().isEmpty() ? null : normalizeColor(input.colorHex()), now);
    }
    if (input.status() != null) {
      goal.changeStatus(input.status(), now);
    }

    FinancialGoal saved = goals.saveAndFlush(goal);
    if (linked == null && saved.getLinkedAccountId() != null) {
      linked = accounts.findByIdAndUserId(saved.getLinkedAccountId(), userId).orElse(null);
    }
    BigDecimal current = contributions.sumByGoal(userId, saved.getId());
    GoalCalculator.Projection projection =
        GoalCalculator.project(
            saved.getTargetAmount(),
            current,
            saved.getTargetDate(),
            saved.getStatus(),
            saved.getCreatedAt(),
            LocalDate.now(clock));
    return toResponse(saved, projection, linked);
  }

  @Transactional
  public void delete(long userId, long goalId) {
    FinancialGoal goal =
        goals
            .findByIdAndUserId(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND));
    goals.delete(goal);
    goals.flush();
  }

  @Transactional(readOnly = true)
  public List<GoalContributionResponse> listContributions(long userId, long goalId) {
    if (goals.findByIdAndUserId(goalId, userId).isEmpty()) {
      throw ApiException.notFound(GOAL_NOT_FOUND);
    }
    return contributions.findAllOfGoal(userId, goalId).stream()
        .map(GoalService::toContributionResponse)
        .toList();
  }

  @Transactional
  public GoalContributionResponse addContribution(
      long userId, long goalId, GoalContributionInput input) {
    FinancialGoal goal =
        goals
            .findForUpdate(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND));

    if (goal.getStatus() != GoalStatus.ACTIVE) {
      throw ApiException.validation("Apenas metas ativas aceitam aportes ou resgates.");
    }
    if (input.amount().signum() == 0) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("amount", "O valor deve ser diferente de zero.");
    }
    validateDate(input.contributionDate(), "contributionDate");

    BigDecimal current = contributions.sumByGoal(userId, goalId);
    if (current.add(input.amount()).signum() < 0) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("amount", "O resgate não pode exceder o saldo acumulado da meta.");
    }

    Long transferId = null;
    if (input.transferAccountId() != null) {
      Long linkedAccountId = goal.getLinkedAccountId();
      if (linkedAccountId == null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "transferAccountId",
                "Vincule uma conta de reserva à meta para gerar transferência automática.");
      }
      if (linkedAccountId.equals(input.transferAccountId())) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "transferAccountId",
                "Escolha uma conta diferente da conta de reserva vinculada à meta.");
      }
      boolean isDeposit = input.amount().signum() > 0;
      long fromId = isDeposit ? input.transferAccountId() : linkedAccountId;
      long toId = isDeposit ? linkedAccountId : input.transferAccountId();
      String prefix = isDeposit ? "Aporte: " : "Resgate: ";
      String description = truncate(prefix + goal.getName(), MAX_TRANSFER_DESCRIPTION_LENGTH);
      transferId =
          transferService
              .create(
                  userId,
                  new TransferInput(
                      fromId, toId, input.amount().abs(), input.contributionDate(), description))
              .id();
    }

    Instant now = clock.instant();
    GoalContribution saved =
        contributions.saveAndFlush(
            new GoalContribution(
                goalId,
                userId,
                input.amount(),
                input.contributionDate(),
                normalizeNote(input.note()),
                transferId,
                now));
    goal.touch(now);
    goals.save(goal);
    return toContributionResponse(saved);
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
    Map<Long, BigDecimal> sumsByGoal = loadSums(userId, ids);
    LocalDate today = LocalDate.now(clock);

    BigDecimal totalTarget = BigDecimal.ZERO;
    BigDecimal totalSaved = BigDecimal.ZERO;
    List<DashboardGoalItem> topGoals = new java.util.ArrayList<>(DASHBOARD_TOP_LIMIT);

    for (FinancialGoal goal : active) {
      BigDecimal current = sumsByGoal.getOrDefault(goal.getId(), BigDecimal.ZERO);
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

  private Map<Long, BigDecimal> loadSums(long userId, List<Long> goalIds) {
    Map<Long, BigDecimal> sums = new HashMap<>();
    if (goalIds.isEmpty()) {
      return sums;
    }
    for (Object[] row : contributions.sumByGoalIds(userId, goalIds)) {
      sums.put((Long) row[0], (BigDecimal) row[1]);
    }
    return sums;
  }

  private Map<Long, Account> loadLinkedAccounts(long userId, List<FinancialGoal> list) {
    Set<Long> accountIds =
        list.stream()
            .map(FinancialGoal::getLinkedAccountId)
            .filter(Objects::nonNull)
            .collect(Collectors.toSet());
    if (accountIds.isEmpty()) {
      return Map.of();
    }
    return accounts.findAllOfUser(userId).stream()
        .filter(a -> accountIds.contains(a.getId()))
        .collect(Collectors.toMap(Account::getId, Function.identity()));
  }

  private Account requireEligibleLinkedAccount(long userId, long accountId) {
    Account account =
        accounts
            .findByIdAndUserId(accountId, userId)
            .orElseThrow(() -> ApiException.notFound(ACCOUNT_NOT_FOUND));
    if (!account.holdsBalance()) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "linkedAccountId",
              "Apenas contas bancárias ou em dinheiro podem ser vinculadas a uma meta.");
    }
    if (!account.isActive()) {
      String message = "A conta selecionada está inativa.";
      throw new ApiException(ErrorCode.ACCOUNT_INACTIVE, message)
          .withFieldError("linkedAccountId", message);
    }
    return account;
  }

  private static String requireName(String raw) {
    String stripped = raw == null ? "" : raw.strip();
    if (stripped.isEmpty()) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("name", "Informe o nome da meta.");
    }
    return stripped;
  }

  private static void validateDate(LocalDate date, String field) {
    if (date.isBefore(MIN_DATE) || date.isAfter(MAX_DATE)) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(field, DATE_RANGE_MESSAGE);
    }
  }

  private static String normalizeColor(String colorHex) {
    return colorHex == null ? null : colorHex.toUpperCase(Locale.ROOT);
  }

  private static String normalizeNote(String note) {
    if (note == null) {
      return null;
    }
    String stripped = note.strip();
    return stripped.isEmpty() ? null : stripped;
  }

  private static String truncate(String text, int maxLength) {
    return text.length() <= maxLength ? text : text.substring(0, maxLength);
  }

  private static GoalResponse toResponse(
      FinancialGoal goal, GoalCalculator.Projection projection, Account linked) {
    return new GoalResponse(
        goal.getId(),
        goal.getName(),
        GoalCalculator.scale(goal.getTargetAmount()),
        projection.currentAmount(),
        projection.remainingAmount(),
        projection.progressPercent(),
        goal.getTargetDate(),
        goal.getLinkedAccountId(),
        linked == null ? null : linked.getName(),
        linked == null ? null : linked.isIncludeInBalance(),
        goal.getIcon(),
        goal.getColorHex(),
        goal.getStatus(),
        projection.monthsRemaining(),
        projection.suggestedMonthlyContribution(),
        projection.paceStatus(),
        goal.getVersion(),
        goal.getCreatedAt());
  }

  private static GoalContributionResponse toContributionResponse(GoalContribution c) {
    return new GoalContributionResponse(
        c.getId(),
        c.getGoalId(),
        GoalCalculator.scale(c.getAmount()),
        c.getContributionDate(),
        c.getNote(),
        c.getTransferId(),
        c.getCreatedAt());
  }
}
