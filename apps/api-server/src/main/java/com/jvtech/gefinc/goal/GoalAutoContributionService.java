package com.jvtech.gefinc.goal;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.dashboard.BalanceService;
import com.jvtech.gefinc.goal.GoalDtos.GoalAutoContributionInput;
import com.jvtech.gefinc.goal.GoalDtos.GoalAutoContributionLastRun;
import com.jvtech.gefinc.goal.GoalDtos.GoalAutoContributionResponse;
import com.jvtech.gefinc.goal.GoalDtos.GoalSkippedContribution;
import com.jvtech.gefinc.transaction.IncomeSettlement;
import com.jvtech.gefinc.user.User;
import com.jvtech.gefinc.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Agenda do aporte automático e execução de uma ocorrência. A ordem é a das demais operações que
 * mexem em dinheiro: liquida as receitas vencidas, trava a meta, trava a conta, verifica o saldo e
 * grava.
 */
@Service
public class GoalAutoContributionService {

  private static final String NO_SCHEDULE = "Esta meta não tem aporte automático.";
  private static final String INVALID_FIELDS = "Há campos inválidos.";

  private final FinancialGoalRepository goals;
  private final GoalScheduleRepository schedules;
  private final GoalScheduleRunRepository runs;
  private final GoalContributionRepository contributions;
  private final AccountRepository accounts;
  private final UserRepository users;
  private final BalanceService balances;
  private final IncomeSettlement incomeSettlement;
  private final Clock clock;

  GoalAutoContributionService(
      FinancialGoalRepository goals,
      GoalScheduleRepository schedules,
      GoalScheduleRunRepository runs,
      GoalContributionRepository contributions,
      AccountRepository accounts,
      UserRepository users,
      BalanceService balances,
      IncomeSettlement incomeSettlement,
      Clock clock) {
    this.goals = goals;
    this.schedules = schedules;
    this.runs = runs;
    this.contributions = contributions;
    this.accounts = accounts;
    this.users = users;
    this.balances = balances;
    this.incomeSettlement = incomeSettlement;
    this.clock = clock;
  }

  /**
   * Cria ou substitui a agenda. Se estiver ligada e hoje for ocorrência, tenta o aporte na mesma
   * transação; a falta de saldo não desfaz a gravação.
   */
  @Transactional
  public void save(long userId, long goalId, GoalAutoContributionInput input) {
    // Primeira instrução com acesso a dados: a liquidação desanexa as entidades já carregadas.
    incomeSettlement.settleDue(userId);
    FinancialGoal goal = lockGoal(userId, goalId);
    GoalSchedule schedule = schedules.findOfGoal(userId, goalId).orElse(null);
    requireVersion(schedule, input.version());
    if (input.active() && goal.getStatus() != GoalStatus.ACTIVE) {
      throw ApiException.validation(INVALID_FIELDS)
          .withFieldError("active", "Apenas metas ativas podem ligar o aporte automático.");
    }
    // A conta é travada antes de a agenda ser escrita: a exclusão da conta trava a conta e depois a
    // agenda, e a ordem inversa aqui daria deadlock.
    Account account =
        accounts
            .findForUpdate(input.accountId(), userId)
            .orElseThrow(() -> ApiException.notFound(GoalLedger.ACCOUNT_NOT_FOUND));
    requireAccountToSave(account, schedule, input.active());
    LocalDate today = LocalDate.now(clock);
    requireStartDate(input.startDate(), schedule, today);

    Instant now = clock.instant();
    if (schedule == null) {
      schedule = new GoalSchedule(goalId, userId, now);
    }
    schedule.define(
        account.getId(), input.amount(), input.frequency(), input.startDate(), input.active(), now);
    schedule = schedules.saveAndFlush(schedule);

    if (schedule.isActive() && isOccurrence(schedule, today)) {
      executeLocked(goal, schedule, account, today);
    }
  }

  /** Remove a agenda, em qualquer status da meta. As execuções ficam. */
  @Transactional
  public void remove(long userId, long goalId) {
    lockGoal(userId, goalId);
    GoalSchedule schedule =
        schedules.findOfGoal(userId, goalId).orElseThrow(() -> ApiException.notFound(NO_SCHEDULE));
    schedules.delete(schedule);
  }

  /**
   * A ocorrência de hoje de uma meta, para o job. Devolve {@code true} se aportou. Usuário suspenso
   * ou com exclusão pendente não grava nada, nem liquidação de receita.
   */
  @Transactional
  public boolean executeDue(long userId, long goalId) {
    LocalDate today = LocalDate.now(clock);
    if (!isUsable(userId) || dueSchedule(userId, goalId, today).isEmpty()) {
      return false;
    }
    incomeSettlement.settleDue(userId);
    FinancialGoal goal = goals.findForUpdate(goalId, userId).orElse(null);
    if (goal == null || goal.getStatus() != GoalStatus.ACTIVE) {
      return false;
    }
    // Relida depois da trava: a agenda pode ter sido pausada, alterada ou removida.
    GoalSchedule schedule = dueSchedule(userId, goalId, today).orElse(null);
    if (schedule == null) {
      return false;
    }
    Account account = accounts.findForUpdate(schedule.getAccountId(), userId).orElse(null);
    if (account == null || !account.holdsBalance() || !account.isActive() || !isUsable(userId)) {
      return false;
    }
    return executeLocked(goal, schedule, account, today)
        .filter(result -> result == GoalScheduleResult.EXECUTED)
        .isPresent();
  }

  /** Os dias pulados até ontem que o dono ainda não descartou, um item por meta. */
  List<GoalSkippedContribution> skippedOf(long userId) {
    return runs.findSkippedBefore(userId, LocalDate.now(clock)).stream()
        .map(
            row ->
                new GoalSkippedContribution(
                    (Long) row[0], (String) row[1], (Long) row[2], (LocalDate) row[3]))
        .toList();
  }

  /**
   * Descarta o aviso até {@code through}, em qualquer status da meta e com ou sem agenda. Nunca
   * alcança hoje ou depois: uma data futura não descarta de antemão.
   */
  @Transactional
  public void dismissSkipped(long userId, long goalId, Object through) {
    LocalDate seen = requireThrough(through);
    if (goals.findByIdAndUserId(goalId, userId).isEmpty()) {
      throw ApiException.notFound(GoalLedger.GOAL_NOT_FOUND);
    }
    LocalDate yesterday = LocalDate.now(clock).minusDays(1);
    runs.dismissSkipped(
        userId, goalId, seen.isAfter(yesterday) ? yesterday : seen, clock.instant());
  }

  /** Concluir ou arquivar a meta desliga o automático. A meta já deve estar travada. */
  void turnOff(long userId, long goalId) {
    schedules.findOfGoal(userId, goalId).ifPresent(s -> s.turnOff(clock.instant()));
  }

  /** A exclusão da meta é lógica e não cascateia: a agenda é apagada aqui. */
  void discard(long userId, long goalId) {
    schedules.findOfGoal(userId, goalId).ifPresent(schedules::delete);
  }

  /** O automático de cada meta que tem um, em um número fixo de consultas. */
  Map<Long, GoalAutoContributionResponse> viewsOf(long userId, Collection<Long> goalIds) {
    List<GoalSchedule> found = schedules.findOfGoals(userId, goalIds);
    if (found.isEmpty()) {
      return Map.of();
    }
    Map<Long, Account> owned =
        found.stream().map(GoalSchedule::getAccountId).anyMatch(Objects::nonNull)
            ? accounts.findAllOfUser(userId).stream()
                .collect(Collectors.toMap(Account::getId, Function.identity()))
            : Map.of();
    Map<Long, GoalScheduleRun> latest =
        runs.findLatestSinceStart(userId, goalIds).stream()
            .collect(Collectors.toMap(GoalScheduleRun::getGoalId, Function.identity()));
    LocalDate today = LocalDate.now(clock);

    Map<Long, GoalAutoContributionResponse> views = new HashMap<>();
    for (GoalSchedule schedule : found) {
      Account account = schedule.getAccountId() == null ? null : owned.get(schedule.getAccountId());
      views.put(
          schedule.getGoalId(), toView(schedule, account, latest.get(schedule.getGoalId()), today));
    }
    return views;
  }

  /**
   * Aporta a ocorrência de hoje, com meta e conta já travadas e validadas. Devolve vazio se o dia
   * já foi debitado. Não liquida receitas (desanexaria as entidades) nem lança exceção por falta de
   * saldo (marcaria a transação para desfazer e a agenda se perderia).
   */
  private Optional<GoalScheduleResult> executeLocked(
      FinancialGoal goal, GoalSchedule schedule, Account account, LocalDate today) {
    long userId = schedule.getUserId();
    long goalId = schedule.getGoalId();
    GoalScheduleRun run = runs.findOfDay(userId, goalId, today).orElse(null);
    if (run != null && run.getResult() == GoalScheduleResult.EXECUTED) {
      return Optional.empty();
    }

    Instant now = clock.instant();
    GoalScheduleResult result = GoalScheduleResult.INSUFFICIENT_BALANCE;
    Long contributionId = null;
    if (balances.balanceOfToday(userId, account.getId()).compareTo(schedule.getAmount()) >= 0) {
      contributionId =
          contributions
              .saveAndFlush(
                  new GoalContribution(
                      goalId,
                      userId,
                      schedule.getAmount(),
                      today,
                      null,
                      GoalFunding.ACCOUNT,
                      account.getId(),
                      GoalContributionOrigin.AUTOMATIC,
                      now))
              .getId();
      goal.touch(now);
      goals.saveAndFlush(goal);
      result = GoalScheduleResult.EXECUTED;
    }

    if (run == null) {
      run = new GoalScheduleRun(goalId, userId, today);
    }
    run.record(result, contributionId, now);
    runs.saveAndFlush(run);
    return Optional.of(result);
  }

  private FinancialGoal lockGoal(long userId, long goalId) {
    return goals
        .findForUpdate(goalId, userId)
        .orElseThrow(() -> ApiException.notFound(GoalLedger.GOAL_NOT_FOUND));
  }

  private boolean isUsable(long userId) {
    return users.findById(userId).map(User::isActive).orElse(false);
  }

  private Optional<GoalSchedule> dueSchedule(long userId, long goalId, LocalDate today) {
    return schedules
        .findOfGoal(userId, goalId)
        .filter(s -> s.isActive() && s.getAccountId() != null && isOccurrence(s, today));
  }

  private static boolean isOccurrence(GoalSchedule schedule, LocalDate day) {
    return GoalScheduleCalendar.isOccurrence(schedule.getStartDate(), schedule.getFrequency(), day);
  }

  /** A versão é obrigatória quando a agenda existe e proibida quando não existe. */
  private static void requireVersion(GoalSchedule schedule, Long version) {
    Long current = schedule == null ? null : schedule.getVersion();
    if (!Objects.equals(current, version)) {
      throw new ApiException(
          ErrorCode.STALE_VERSION,
          "O aporte automático foi alterado em outro lugar. Recarregue e tente novamente.");
    }
  }

  /**
   * A conta precisa estar apta para gravar. A exceção é pausar mantendo a conta já gravada, mesmo
   * que ela tenha sido inativada.
   */
  private static void requireAccountToSave(Account account, GoalSchedule current, boolean active) {
    boolean pausing = !active && current != null && account.getId().equals(current.getAccountId());
    if (!pausing) {
      GoalLedger.requireEligible(account);
    }
  }

  private static LocalDate requireThrough(Object through) {
    if (through instanceof String text) {
      try {
        LocalDate date = LocalDate.parse(text);
        GoalService.validateDate(date, "through");
        return date;
      } catch (DateTimeParseException e) {
        // Cai na mesma resposta de um valor que não é texto.
      }
    }
    throw ApiException.validation(INVALID_FIELDS)
        .withFieldError("through", "Informe uma data válida.");
  }

  /** Só o início definido ou alterado precisa ser de hoje em diante. */
  private static void requireStartDate(LocalDate start, GoalSchedule current, LocalDate today) {
    GoalService.validateDate(start, "startDate");
    boolean changed = current == null || !start.equals(current.getStartDate());
    if (changed && start.isBefore(today)) {
      throw ApiException.validation(INVALID_FIELDS)
          .withFieldError("startDate", "A data de início não pode ser anterior a hoje.");
    }
  }

  private static GoalAutoContributionResponse toView(
      GoalSchedule schedule, Account account, GoalScheduleRun lastRun, LocalDate today) {
    GoalScheduleStatus status = statusOf(schedule, account);
    LocalDate next = null;
    if (status == GoalScheduleStatus.ACTIVE) {
      boolean doneToday =
          lastRun != null
              && lastRun.getOccurrenceDate().equals(today)
              && lastRun.getResult() == GoalScheduleResult.EXECUTED;
      next =
          GoalScheduleCalendar.nextOccurrence(
              schedule.getStartDate(),
              schedule.getFrequency(),
              doneToday ? today.plusDays(1) : today);
    }
    return new GoalAutoContributionResponse(
        schedule.getAccountId(),
        account == null ? null : account.getName(),
        GoalCalculator.scale(schedule.getAmount()),
        schedule.getFrequency(),
        schedule.getStartDate(),
        schedule.isActive(),
        status,
        next,
        lastRun == null
            ? null
            : new GoalAutoContributionLastRun(lastRun.getOccurrenceDate(), lastRun.getResult()),
        schedule.getVersion());
  }

  private static GoalScheduleStatus statusOf(GoalSchedule schedule, Account account) {
    if (account == null) {
      return GoalScheduleStatus.ACCOUNT_REMOVED;
    }
    if (!account.isActive()) {
      return GoalScheduleStatus.ACCOUNT_INACTIVE;
    }
    return schedule.isActive() ? GoalScheduleStatus.ACTIVE : GoalScheduleStatus.PAUSED;
  }
}
