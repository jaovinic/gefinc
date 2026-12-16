package com.jvtech.gefinc.goal;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.dashboard.BalanceService;
import com.jvtech.gefinc.goal.GoalDtos.GoalContributionInput;
import com.jvtech.gefinc.transaction.IncomeSettlement;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Locale;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Razão das metas: aporte, resgate e exclusão de movimentação. Toda operação que mexe em dinheiro
 * segue a mesma ordem: liquida as receitas vencidas (primeira instrução, porque a liquidação limpa
 * o contexto de persistência), trava a meta, trava a conta, verifica o saldo e só então grava. O
 * aporte e o resgate nunca criam transferência, lançamento, receita ou despesa.
 */
@Service
public class GoalLedger {

  static final String GOAL_NOT_FOUND = "Meta não encontrada.";
  static final String ACCOUNT_NOT_FOUND = "Conta não encontrada.";
  static final String CONTRIBUTION_NOT_FOUND = "Movimentação não encontrada.";
  static final String CHOOSE_ACCOUNT_MESSAGE =
      "Escolha a conta. Se o aplicativo não mostrar essa opção, atualize-o.";
  private static final String INVALID_FIELDS = "Há campos inválidos.";

  /** Movimentação gravada e o nome da conta movimentada, para a resposta. */
  public record Posted(GoalContribution contribution, String accountName) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Posted[REDACTED]";
    }
  }

  private final FinancialGoalRepository goals;
  private final GoalContributionRepository contributions;
  private final AccountRepository accounts;
  private final GoalScheduleRepository schedules;
  private final BalanceService balances;
  private final IncomeSettlement incomeSettlement;
  private final Clock clock;

  GoalLedger(
      FinancialGoalRepository goals,
      GoalContributionRepository contributions,
      AccountRepository accounts,
      GoalScheduleRepository schedules,
      BalanceService balances,
      IncomeSettlement incomeSettlement,
      Clock clock) {
    this.goals = goals;
    this.contributions = contributions;
    this.accounts = accounts;
    this.schedules = schedules;
    this.balances = balances;
    this.incomeSettlement = incomeSettlement;
    this.clock = clock;
  }

  /**
   * Aporte (valor positivo, sai da conta, exige saldo realizado de hoje) ou resgate (negativo,
   * entra na conta, limitado ao total da meta). Sempre datado de hoje e só em meta ativa.
   */
  @Transactional
  public Posted contribute(long userId, long goalId, GoalContributionInput input) {
    BigDecimal amount = input.amount();
    if (amount.signum() == 0) {
      throw ApiException.validation(INVALID_FIELDS)
          .withFieldError("amount", "O valor deve ser diferente de zero.");
    }
    if (input.accountId() == null) {
      throw ApiException.validation(INVALID_FIELDS)
          .withFieldError("accountId", CHOOSE_ACCOUNT_MESSAGE);
    }
    LocalDate today = LocalDate.now(clock);
    if (input.contributionDate() != null && !input.contributionDate().equals(today)) {
      throw ApiException.validation(INVALID_FIELDS)
          .withFieldError(
              "contributionDate", "Aportes e resgates são sempre de hoje. Não informe a data.");
    }

    // Primeira instrução com acesso a dados: a liquidação desanexa as entidades já carregadas.
    incomeSettlement.settleDue(userId);
    FinancialGoal goal =
        goals
            .findForUpdate(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND));
    if (goal.getStatus() != GoalStatus.ACTIVE) {
      throw ApiException.validation("Apenas metas ativas aceitam aportes ou resgates.");
    }
    Account account =
        accounts
            .findForUpdate(input.accountId(), userId)
            .orElseThrow(() -> ApiException.notFound(ACCOUNT_NOT_FOUND));
    requireEligible(account);

    if (amount.signum() < 0) {
      requireScheduledDestination(userId, goalId, account.getId());
      BigDecimal current = contributions.sumByGoal(userId, goalId);
      if (current.add(amount).signum() < 0) {
        throw ApiException.validation(INVALID_FIELDS)
            .withFieldError("amount", "O resgate não pode exceder o saldo acumulado da meta.");
      }
    } else {
      BigDecimal available = balances.balanceOfToday(userId, account.getId());
      if (available.compareTo(amount) < 0) {
        throw insufficientAccount(account, available, amount);
      }
    }

    Instant now = clock.instant();
    GoalContribution saved =
        contributions.saveAndFlush(
            new GoalContribution(
                goalId,
                userId,
                amount,
                today,
                normalizeNote(input.note()),
                GoalFunding.ACCOUNT,
                account.getId(),
                GoalContributionOrigin.MANUAL,
                now));
    goal.touch(now);
    goals.save(goal);
    return new Posted(saved, account.getName());
  }

  /**
   * Desfaz uma movimentação, em qualquer status da meta. Recusa se deixar negativo o total da meta
   * ou, ao desfazer um resgate (que passa a debitar a conta), a conta de destino; só o saldo de
   * hoje é verificado. Desfazer um aporte devolve o valor à conta de onde saiu.
   */
  @Transactional
  public void remove(long userId, long goalId, long contributionId) {
    incomeSettlement.settleDue(userId);
    FinancialGoal goal =
        goals
            .findForUpdate(goalId, userId)
            .orElseThrow(() -> ApiException.notFound(GOAL_NOT_FOUND));
    // Relida depois da trava: se outra requisição já a removeu, responde como inexistente.
    GoalContribution contribution =
        contributions
            .findOfGoal(contributionId, goalId, userId)
            .orElseThrow(() -> ApiException.notFound(CONTRIBUTION_NOT_FOUND));
    BigDecimal value = contribution.getAmount();

    BigDecimal total = contributions.sumByGoal(userId, goalId);
    if (total.subtract(value).signum() < 0) {
      throw insufficientGoal(total, value);
    }
    if (contribution.getFunding() == GoalFunding.ACCOUNT && value.signum() < 0) {
      Account account =
          accounts
              .findForUpdate(contribution.getAccountId(), userId)
              .orElseThrow(() -> ApiException.notFound(ACCOUNT_NOT_FOUND));
      BigDecimal available = balances.balanceOfToday(userId, account.getId());
      BigDecimal required = value.negate();
      if (available.compareTo(required) < 0) {
        throw insufficientAccount(account, available, required);
      }
    }

    contributions.delete(contribution);
    contributions.flush();
    goal.touch(clock.instant());
    goals.save(goal);
  }

  /**
   * Com aporte automático (ligado ou pausado) numa conta utilizável, todo resgate volta para ela.
   * Sem agenda, ou com a conta dela excluída ou inativa, o usuário escolhe.
   */
  private void requireScheduledDestination(long userId, long goalId, long chosenAccountId) {
    schedules
        .findOfGoal(userId, goalId)
        .map(GoalSchedule::getAccountId)
        .filter(scheduled -> scheduled != chosenAccountId)
        .flatMap(scheduled -> accounts.findByIdAndUserId(scheduled, userId))
        .filter(scheduled -> scheduled.isActive() && scheduled.holdsBalance())
        .ifPresent(
            scheduled -> {
              throw ApiException.validation(INVALID_FIELDS)
                  .withFieldError(
                      "accountId",
                      "Esta meta tem aporte automático: o resgate vai para a conta "
                          + scheduled.getName()
                          + ".");
            });
  }

  static void requireEligible(Account account) {
    if (!account.holdsBalance()) {
      throw ApiException.validation(INVALID_FIELDS)
          .withFieldError(
              "accountId",
              "Escolha uma conta bancária ou em dinheiro. Cartão e crediário não servem.");
    }
    if (!account.isActive()) {
      String message = "A conta selecionada está inativa.";
      throw new ApiException(ErrorCode.ACCOUNT_INACTIVE, message)
          .withFieldError("accountId", message);
    }
  }

  private static ApiException insufficientAccount(
      Account account, BigDecimal available, BigDecimal required) {
    return insufficient(
        "ACCOUNT",
        "Saldo insuficiente na conta " + account.getName(),
        account.getId(),
        available,
        required);
  }

  private static ApiException insufficientGoal(BigDecimal available, BigDecimal required) {
    return insufficient("GOAL", "Saldo insuficiente na meta", null, available, required);
  }

  private static ApiException insufficient(
      String subject, String prefix, Long accountId, BigDecimal available, BigDecimal required) {
    ApiException error =
        new ApiException(
                ErrorCode.INSUFFICIENT_BALANCE,
                prefix
                    + ": há "
                    + formatMoney(available)
                    + " e são necessários "
                    + formatMoney(required)
                    + ".")
            .with("subject", subject);
    if (accountId != null) {
      error.with("accountId", accountId);
    }
    return error.with("available", plain(available)).with("required", plain(required));
  }

  private static String plain(BigDecimal value) {
    return value.setScale(2, RoundingMode.HALF_UP).toPlainString();
  }

  static String formatMoney(BigDecimal value) {
    DecimalFormat format =
        new DecimalFormat(
            "#,##0.00", DecimalFormatSymbols.getInstance(Locale.forLanguageTag("pt-BR")));
    return (value.signum() < 0 ? "-" : "") + "R$ " + format.format(value.abs());
  }

  private static String normalizeNote(String note) {
    if (note == null) {
      return null;
    }
    String stripped = note.strip();
    return stripped.isEmpty() ? null : stripped;
  }
}
