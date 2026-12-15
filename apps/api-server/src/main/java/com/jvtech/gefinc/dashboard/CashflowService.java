package com.jvtech.gefinc.dashboard;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountHolderResolver;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.goal.GoalContributionRepository;
import com.jvtech.gefinc.transaction.TransactionStatus;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Fluxo de caixa mensal e diário: mantém o saldo residual previsto de cada mês (receitas previstas
 * menos despesas previstas, independentemente do status — FR-028) e o saldo acumulado das contas
 * incluídas no Saldo Geral, sem dupla contagem de itens já liquidados até hoje.
 *
 * <p>Regra do saldo acumulado, com M o mês atual, S o saldo real de hoje e V o líquido do que está
 * em aberto em meses anteriores a M (sem limite para trás):
 *
 * <ul>
 *   <li>M abre em S e fecha em S + V + pendente(M);
 *   <li>um mês futuro F abre no fechamento de F-1 e soma o pendente(F);
 *   <li>um mês passado P mostra o saldo realizado: abre no saldo real do fim de P-1 e fecha no do
 *       fim de P.
 * </ul>
 *
 * <p>Nenhum mês depende do mês inicial consultado. O fechamento de M-1 difere da abertura de M de
 * propósito: M abre no saldo de hoje, que já inclui o que se movimentou no próprio M. O histórico é
 * recalculado com as flags atuais das contas e o saldo inicial não tem data (ver {@link
 * BalanceService}).
 */
@Service
public class CashflowService {

  static final int MAX_MONTHS = 24;

  /** Limite inferior da busca do que ficou em aberto: na prática, desde sempre. */
  private static final YearMonth FIRST_MONTH = YearMonth.of(1900, 1);

  public record Month(
      YearMonth month,
      BigDecimal expectedIncome,
      BigDecimal expectedExpense,
      BigDecimal residual,
      BigDecimal openingBalance,
      BigDecimal projectedEndBalance,
      BigDecimal goalDeposits,
      BigDecimal goalWithdrawals) {

    Month withGoalFlows(BigDecimal deposits, BigDecimal withdrawals) {
      return new Month(
          month,
          expectedIncome,
          expectedExpense,
          residual,
          openingBalance,
          projectedEndBalance,
          scale(deposits),
          scale(withdrawals));
    }

    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Month[REDACTED]";
    }
  }

  public record Day(
      LocalDate date, BigDecimal income, BigDecimal expense, BigDecimal projectedBalance) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Day[REDACTED]";
    }
  }

  public record Daily(
      YearMonth month,
      BigDecimal openingBalance,
      BigDecimal lowestBalance,
      LocalDate lowestBalanceDate,
      List<Day> days) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Daily[REDACTED]";
    }
  }

  record DailyMovement(BigDecimal income, BigDecimal expense) {
    static final DailyMovement ZERO = new DailyMovement(BigDecimal.ZERO, BigDecimal.ZERO);

    DailyMovement addIncome(BigDecimal amount) {
      return new DailyMovement(income.add(amount), expense);
    }

    DailyMovement addExpense(BigDecimal amount) {
      return new DailyMovement(income, expense.add(amount));
    }

    DailyMovement add(DailyMovement other) {
      return new DailyMovement(income.add(other.income), expense.add(other.expense));
    }

    BigDecimal net() {
      return income.subtract(expense);
    }
  }

  private record AccountScope(
      HolderType holderFilter,
      Set<Long> allowedAccountIds,
      Set<Long> includedBalanceIds,
      Set<Long> includedCardIds) {}

  @PersistenceContext private EntityManager em;

  private final BalanceService balanceService;
  private final AccountRepository accounts;
  private final GoalContributionRepository goalContributions;
  private final Clock clock;

  CashflowService(
      BalanceService balanceService,
      AccountRepository accounts,
      GoalContributionRepository goalContributions,
      Clock clock) {
    this.balanceService = balanceService;
    this.accounts = accounts;
    this.goalContributions = goalContributions;
    this.clock = clock;
  }

  @Transactional
  public List<Month> cashflow(long userId, YearMonth from, int months) {
    return cashflow(userId, from, months, null);
  }

  @Transactional
  public List<Month> cashflow(long userId, YearMonth from, int months, HolderType holderType) {
    if (months < 1 || months > MAX_MONTHS) {
      throw new ApiException(
          ErrorCode.BAD_REQUEST, "A quantidade de meses deve estar entre 1 e " + MAX_MONTHS + ".");
    }
    LocalDate today = LocalDate.now(clock);
    YearMonth currentMonth = YearMonth.from(today);
    BigDecimal currentBalance = balanceService.balances(userId, holderType).total();
    AccountScope scope = accountScope(userId, holderType);

    YearMonth lastMonth = from.plusMonths(months - 1L);
    Map<String, BigDecimal> expectedSums = expectedByMonth(userId, from, lastMonth, scope);
    Map<YearMonth, DailyMovement> pending =
        lastMonth.isBefore(currentMonth)
            ? Map.of()
            : pendingByMonth(userId, FIRST_MONTH, lastMonth, today, scope);

    BalanceService.Realized realized = null;
    if (from.isBefore(currentMonth)) {
      YearMonth lastPast =
          lastMonth.isBefore(currentMonth) ? lastMonth : currentMonth.minusMonths(1L);
      realized =
          balanceService.realized(userId, holderType, from.atDay(1), lastPast.atEndOfMonth());
    }

    List<Month> result =
        accumulateMonths(
            from, months, currentMonth, currentBalance, expectedSums, pending, realized);
    return withGoalFlows(userId, from, lastMonth, scope, result);
  }

  /**
   * Acrescenta a cada mês o que foi guardado em metas (saída) e resgatado delas (entrada), com o
   * mesmo recorte de contas dos valores previstos: todas sem filtro e, com filtro PF/PJ, só as do
   * titular. Não entram em receitas, despesas previstas nem no resíduo; os saldos já refletem a
   * razão.
   */
  private List<Month> withGoalFlows(
      long userId, YearMonth from, YearMonth to, AccountScope scope, List<Month> months) {
    Map<YearMonth, BigDecimal[]> flows = new HashMap<>();
    if (scope.holderFilter() == null || !scope.allowedAccountIds().isEmpty()) {
      for (Object[] row :
          goalContributions.sumsByAccountAndDay(userId, from.atDay(1), to.atEndOfMonth())) {
        if (scope.holderFilter() != null && !scope.allowedAccountIds().contains((Long) row[0])) {
          continue;
        }
        BigDecimal[] flow =
            flows.computeIfAbsent(
                YearMonth.from((LocalDate) row[1]),
                m -> new BigDecimal[] {BigDecimal.ZERO, BigDecimal.ZERO});
        flow[0] = flow[0].add((BigDecimal) row[2]);
        flow[1] = flow[1].add(((BigDecimal) row[3]).negate());
      }
    }
    return months.stream()
        .map(
            m -> {
              BigDecimal[] flow = flows.get(m.month());
              return flow == null
                  ? m.withGoalFlows(BigDecimal.ZERO, BigDecimal.ZERO)
                  : m.withGoalFlows(flow[0], flow[1]);
            })
        .toList();
  }

  @Transactional
  public Daily dailyCashflow(long userId, YearMonth month) {
    return dailyCashflow(userId, month, null);
  }

  @Transactional
  public Daily dailyCashflow(long userId, YearMonth month, HolderType holderType) {
    LocalDate today = LocalDate.now(clock);
    YearMonth currentMonth = YearMonth.from(today);
    LocalDate lastDay = month.atEndOfMonth();
    if (month.isBefore(currentMonth)) {
      BalanceService.Realized realized =
          balanceService.realized(userId, holderType, month.atDay(1), lastDay);
      return buildDaily(month, month.atDay(1), lastDay, realized.openingBalance(), realized.days());
    }

    BigDecimal openingBalance = balanceService.balances(userId, holderType).total();
    AccountScope scope = accountScope(userId, holderType);
    DailyMovement before =
        pendingByMonth(userId, FIRST_MONTH, month.minusMonths(1L), today, scope).values().stream()
            .reduce(DailyMovement.ZERO, DailyMovement::add);

    LocalDate firstDay = month.equals(currentMonth) ? today : month.atDay(1);
    Map<LocalDate, DailyMovement> movements =
        pendingMovementsByDay(userId, month, firstDay, lastDay, today, scope);
    if (month.equals(currentMonth)) {
      // O atrasado de meses anteriores entra na curva de hoje.
      movements.merge(today, before, DailyMovement::add);
    } else {
      openingBalance = openingBalance.add(before.net());
    }

    return buildDaily(month, firstDay, lastDay, openingBalance, movements);
  }

  /**
   * {@code pending} traz o que está em aberto por mês, inclusive os anteriores ao atual; {@code
   * realized} é exigido quando {@code from} é um mês passado.
   */
  static List<Month> accumulateMonths(
      YearMonth from,
      int months,
      YearMonth currentMonth,
      BigDecimal currentBalance,
      Map<String, BigDecimal> expectedSums,
      Map<YearMonth, DailyMovement> pending,
      BalanceService.Realized realized) {
    Map<YearMonth, BigDecimal> realizedNet = new HashMap<>();
    if (realized != null) {
      realized
          .days()
          .forEach(
              (date, mv) -> realizedNet.merge(YearMonth.from(date), mv.net(), BigDecimal::add));
    }
    BigDecimal past = realized != null ? realized.openingBalance() : BigDecimal.ZERO;

    // Fechamento projetado do mês anterior ao primeiro pedido, contado sempre a partir do atual.
    YearMonth firstProjected = from.isAfter(currentMonth) ? from : currentMonth;
    BigDecimal projected = currentBalance;
    for (Map.Entry<YearMonth, DailyMovement> e : pending.entrySet()) {
      if (e.getKey().isBefore(firstProjected)) {
        projected = projected.add(e.getValue().net());
      }
    }

    List<Month> result = new ArrayList<>(months);
    for (int i = 0; i < months; i++) {
      YearMonth month = from.plusMonths(i);
      BigDecimal income =
          expectedSums.getOrDefault(month.atDay(1) + "|" + CategoryType.INCOME, BigDecimal.ZERO);
      BigDecimal expense =
          expectedSums.getOrDefault(month.atDay(1) + "|" + CategoryType.EXPENSE, BigDecimal.ZERO);
      BigDecimal opening;
      BigDecimal end;
      if (month.isBefore(currentMonth)) {
        opening = past;
        end = past.add(realizedNet.getOrDefault(month, BigDecimal.ZERO));
        past = end;
      } else {
        // O atual abre no saldo de hoje; o atrasado só aparece no fechamento dele.
        opening = month.equals(currentMonth) ? currentBalance : projected;
        projected = projected.add(pending.getOrDefault(month, DailyMovement.ZERO).net());
        end = projected;
      }
      result.add(
          new Month(
              month,
              scale(income),
              scale(expense),
              scale(income.subtract(expense)),
              scale(opening),
              scale(end),
              scale(BigDecimal.ZERO),
              scale(BigDecimal.ZERO)));
    }
    return result;
  }

  static Daily buildDaily(
      YearMonth month,
      LocalDate firstDay,
      LocalDate lastDay,
      BigDecimal openingBalance,
      Map<LocalDate, DailyMovement> movements) {
    List<Day> days = new ArrayList<>();
    BigDecimal running = openingBalance;
    BigDecimal lowest = null;
    LocalDate lowestDate = firstDay;

    for (LocalDate d = firstDay; !d.isAfter(lastDay); d = d.plusDays(1)) {
      DailyMovement mv = movements.getOrDefault(d, DailyMovement.ZERO);
      running = running.add(mv.net());
      if (lowest == null || running.compareTo(lowest) < 0) {
        lowest = running;
        lowestDate = d;
      }
      days.add(new Day(d, scale(mv.income()), scale(mv.expense()), scale(running)));
    }
    return new Daily(
        month,
        scale(openingBalance),
        scale(lowest != null ? lowest : openingBalance),
        lowestDate,
        days);
  }

  private AccountScope accountScope(long userId, HolderType holderType) {
    List<Account> all = accounts.findAllOfUser(userId);
    Map<Long, Account> byId = new HashMap<>();
    all.forEach(a -> byId.put(a.getId(), a));

    Set<Long> allowed = new HashSet<>();
    Set<Long> includedBalance = new HashSet<>();
    Set<Long> excludedBalance = new HashSet<>();
    for (Account a : all) {
      boolean matchesHolder = AccountHolderResolver.matches(a, holderType, byId);
      if (matchesHolder) {
        allowed.add(a.getId());
      }
      if (a.holdsBalance()) {
        if (matchesHolder && a.isActive() && a.isIncludeInBalance()) {
          includedBalance.add(a.getId());
        } else {
          excludedBalance.add(a.getId());
        }
      }
    }
    Set<Long> includedCards = new HashSet<>();
    for (Account a : all) {
      if (a.isCreditCard() && AccountHolderResolver.matches(a, holderType, byId)) {
        Long bankId = a.getBankAccountId();
        if (bankId == null || !excludedBalance.contains(bankId)) {
          includedCards.add(a.getId());
        }
      }
    }
    return new AccountScope(holderType, allowed, includedBalance, includedCards);
  }

  private Map<String, BigDecimal> expectedByMonth(
      long userId, YearMonth from, YearMonth to, AccountScope scope) {
    if (scope.holderFilter() != null && scope.allowedAccountIds().isEmpty()) {
      return Map.of();
    }
    List<?> rows =
        em.createQuery(
                "select t.referenceMonth, c.type, sum(t.amount) from Transaction t, Category c"
                    + " where c.id = t.categoryId and c.userId = t.userId and t.userId = :userId"
                    + " and t.referenceMonth between :from and :to"
                    + (scope.holderFilter() != null ? " and t.accountId in :accounts" : "")
                    + " group by t.referenceMonth, c.type")
            .setParameter("userId", userId)
            .setParameter("from", from.atDay(1))
            .setParameter("to", to.atDay(1))
            .setParameter(
                scope.holderFilter() != null ? "accounts" : "userId",
                scope.holderFilter() != null ? scope.allowedAccountIds() : userId)
            .getResultList();
    Map<String, BigDecimal> sums = new HashMap<>();
    for (Object row : rows) {
      Object[] r = (Object[]) row;
      sums.put(r[0] + "|" + r[1], (BigDecimal) r[2]);
    }
    return sums;
  }

  /** O que está em aberto (ainda fora do saldo real) em cada mês de referência. */
  private Map<YearMonth, DailyMovement> pendingByMonth(
      long userId, YearMonth from, YearMonth to, LocalDate today, AccountScope scope) {
    Map<YearMonth, DailyMovement> pending = new HashMap<>();
    LocalDate first = from.atDay(1);
    LocalDate last = to.atDay(1);

    // 1. Lançamentos não liquidados fora de cartão (CHECKING, CASH incluídas no saldo e
    // STORE_CREDIT).
    List<Object[]> nonCard =
        em.createQuery(
                "select t.referenceMonth, t.accountId, a.type, c.type, sum(t.amount)"
                    + " from Transaction t, Category c, Account a"
                    + " where c.id = t.categoryId and c.userId = t.userId"
                    + " and a.id = t.accountId and a.userId = t.userId"
                    + " and t.userId = :userId and a.type <> :card"
                    + " and t.referenceMonth between :from and :to"
                    + " and (t.status = :pending"
                    + " or (t.status = :paid and t.settledByPaymentId is null"
                    + " and t.paymentDate > :today))"
                    + " group by t.referenceMonth, t.accountId, a.type, c.type",
                Object[].class)
            .setParameter("userId", userId)
            .setParameter("card", AccountType.CREDIT_CARD)
            .setParameter("from", first)
            .setParameter("to", last)
            .setParameter("pending", TransactionStatus.PENDING)
            .setParameter("paid", TransactionStatus.PAID)
            .setParameter("today", today)
            .getResultList();
    for (Object[] r : nonCard) {
      YearMonth month = YearMonth.from((LocalDate) r[0]);
      long accountId = (Long) r[1];
      AccountType accountType = (AccountType) r[2];
      CategoryType kind = (CategoryType) r[3];
      BigDecimal sum = (BigDecimal) r[4];
      if (!affectsBalance(accountId, accountType, kind, scope)) {
        continue;
      }
      post(pending, month, kind == CategoryType.INCOME ? sum : sum.negate());
    }

    // 2. Faturas de cartão: restante ainda não abatido do saldo atual (evita dupla contagem de
    // pagamentos parciais de fatura e itens pagos individualmente até hoje).
    if (!scope.includedCardIds().isEmpty()) {
      Map<String, BigDecimal> invoicePaymentsUntilToday =
          cardInvoicePaymentsUntil(userId, scope.includedCardIds(), first, last, today);
      List<Object[]> cardRows =
          em.createQuery(
                  "select t.accountId, t.referenceMonth, sum(t.amount),"
                      + " sum(case when t.status = :paid and t.settledByPaymentId is null"
                      + " and t.paymentDate <= :today then t.amount else 0 end)"
                      + " from Transaction t, Category c"
                      + " where c.id = t.categoryId and c.userId = t.userId"
                      + " and t.userId = :userId and c.type = :expense"
                      + " and t.accountId in :cards"
                      + " and t.referenceMonth between :from and :to"
                      + " group by t.accountId, t.referenceMonth",
                  Object[].class)
              .setParameter("userId", userId)
              .setParameter("paid", TransactionStatus.PAID)
              .setParameter("today", today)
              .setParameter("expense", CategoryType.EXPENSE)
              .setParameter("cards", scope.includedCardIds())
              .setParameter("from", first)
              .setParameter("to", last)
              .getResultList();
      for (Object[] r : cardRows) {
        long cardId = (Long) r[0];
        LocalDate refMonth = (LocalDate) r[1];
        BigDecimal total = (BigDecimal) r[2];
        BigDecimal paidIndividually = (BigDecimal) r[3];
        BigDecimal paidByInvoice =
            invoicePaymentsUntilToday.getOrDefault(cardId + "|" + refMonth, BigDecimal.ZERO);
        BigDecimal remaining = total.subtract(paidIndividually).subtract(paidByInvoice);
        if (remaining.signum() > 0) {
          post(pending, YearMonth.from(refMonth), remaining.negate());
        }
      }
    }

    // 3. Transferências futuras entre conta incluída e conta excluída do Saldo Geral.
    LocalDate transferStart = first.isAfter(today) ? first : today.plusDays(1);
    LocalDate transferEnd = to.atEndOfMonth();
    if (!transferStart.isAfter(transferEnd)) {
      List<Object[]> futureTransfers =
          em.createQuery(
                  "select t.transferDate, t.fromAccountId, t.toAccountId, t.amount"
                      + " from AccountTransfer t where t.userId = :userId"
                      + " and t.transferDate between :from and :to",
                  Object[].class)
              .setParameter("userId", userId)
              .setParameter("from", transferStart)
              .setParameter("to", transferEnd)
              .getResultList();
      for (Object[] r : futureTransfers) {
        YearMonth month = YearMonth.from((LocalDate) r[0]);
        BigDecimal delta = transferNetDelta((Long) r[1], (Long) r[2], (BigDecimal) r[3], scope);
        if (delta.signum() != 0) {
          post(pending, month, delta);
        }
      }
    }

    return pending;
  }

  private static void post(
      Map<YearMonth, DailyMovement> pending, YearMonth month, BigDecimal delta) {
    DailyMovement movement =
        delta.signum() >= 0
            ? new DailyMovement(delta, BigDecimal.ZERO)
            : new DailyMovement(BigDecimal.ZERO, delta.negate());
    pending.merge(month, movement, DailyMovement::add);
  }

  private Map<LocalDate, DailyMovement> pendingMovementsByDay(
      long userId,
      YearMonth month,
      LocalDate firstDay,
      LocalDate lastDay,
      LocalDate today,
      AccountScope scope) {
    Map<LocalDate, DailyMovement> movements = new HashMap<>();
    LocalDate refMonth = month.atDay(1);

    // 1. Lançamentos não liquidados fora de cartão no mês.
    List<Object[]> nonCard =
        em.createQuery(
                "select t.dueDate, t.accountId, a.type, c.type, sum(t.amount)"
                    + " from Transaction t, Category c, Account a"
                    + " where c.id = t.categoryId and c.userId = t.userId"
                    + " and a.id = t.accountId and a.userId = t.userId"
                    + " and t.userId = :userId and a.type <> :card"
                    + " and t.referenceMonth = :refMonth"
                    + " and (t.status = :pending"
                    + " or (t.status = :paid and t.settledByPaymentId is null"
                    + " and t.paymentDate > :today))"
                    + " group by t.dueDate, t.accountId, a.type, c.type",
                Object[].class)
            .setParameter("userId", userId)
            .setParameter("card", AccountType.CREDIT_CARD)
            .setParameter("refMonth", refMonth)
            .setParameter("pending", TransactionStatus.PENDING)
            .setParameter("paid", TransactionStatus.PAID)
            .setParameter("today", today)
            .getResultList();
    for (Object[] r : nonCard) {
      LocalDate dueDate = clampDate((LocalDate) r[0], firstDay, lastDay);
      long accountId = (Long) r[1];
      AccountType accountType = (AccountType) r[2];
      CategoryType kind = (CategoryType) r[3];
      BigDecimal sum = (BigDecimal) r[4];
      if (!affectsBalance(accountId, accountType, kind, scope)) {
        continue;
      }
      movements.merge(
          dueDate,
          kind == CategoryType.INCOME
              ? new DailyMovement(sum, BigDecimal.ZERO)
              : new DailyMovement(BigDecimal.ZERO, sum),
          (a, b) -> new DailyMovement(a.income().add(b.income()), a.expense().add(b.expense())));
    }

    // 2. Faturas de cartão no mês: entram na data de vencimento da fatura.
    if (!scope.includedCardIds().isEmpty()) {
      Map<String, BigDecimal> invoicePaymentsUntilToday =
          cardInvoicePaymentsUntil(userId, scope.includedCardIds(), refMonth, refMonth, today);
      List<Object[]> cardRows =
          em.createQuery(
                  "select t.accountId, max(t.dueDate), sum(t.amount),"
                      + " sum(case when t.status = :paid and t.settledByPaymentId is null"
                      + " and t.paymentDate <= :today then t.amount else 0 end)"
                      + " from Transaction t, Category c"
                      + " where c.id = t.categoryId and c.userId = t.userId"
                      + " and t.userId = :userId and c.type = :expense"
                      + " and t.accountId in :cards and t.referenceMonth = :refMonth"
                      + " group by t.accountId",
                  Object[].class)
              .setParameter("userId", userId)
              .setParameter("paid", TransactionStatus.PAID)
              .setParameter("today", today)
              .setParameter("expense", CategoryType.EXPENSE)
              .setParameter("cards", scope.includedCardIds())
              .setParameter("refMonth", refMonth)
              .getResultList();
      for (Object[] r : cardRows) {
        long cardId = (Long) r[0];
        LocalDate invoiceDue = clampDate((LocalDate) r[1], firstDay, lastDay);
        BigDecimal total = (BigDecimal) r[2];
        BigDecimal paidIndividually = (BigDecimal) r[3];
        BigDecimal paidByInvoice =
            invoicePaymentsUntilToday.getOrDefault(cardId + "|" + refMonth, BigDecimal.ZERO);
        BigDecimal remaining = total.subtract(paidIndividually).subtract(paidByInvoice);
        if (remaining.signum() > 0) {
          movements.merge(
              invoiceDue,
              new DailyMovement(BigDecimal.ZERO, remaining),
              (a, b) -> new DailyMovement(a.income(), a.expense().add(b.expense())));
        }
      }
    }

    // 3. Transferências futuras no mês entre conta incluída e conta excluída.
    LocalDate transferStart = firstDay.isAfter(today) ? firstDay : today.plusDays(1);
    if (!transferStart.isAfter(lastDay)) {
      List<Object[]> futureTransfers =
          em.createQuery(
                  "select t.transferDate, t.fromAccountId, t.toAccountId, t.amount"
                      + " from AccountTransfer t where t.userId = :userId"
                      + " and t.transferDate between :from and :to",
                  Object[].class)
              .setParameter("userId", userId)
              .setParameter("from", transferStart)
              .setParameter("to", lastDay)
              .getResultList();
      for (Object[] r : futureTransfers) {
        LocalDate date = clampDate((LocalDate) r[0], firstDay, lastDay);
        BigDecimal delta = transferNetDelta((Long) r[1], (Long) r[2], (BigDecimal) r[3], scope);
        if (delta.signum() > 0) {
          movements.merge(
              date,
              new DailyMovement(delta, BigDecimal.ZERO),
              (a, b) -> new DailyMovement(a.income().add(b.income()), a.expense()));
        } else if (delta.signum() < 0) {
          movements.merge(
              date,
              new DailyMovement(BigDecimal.ZERO, delta.negate()),
              (a, b) -> new DailyMovement(a.income(), a.expense().add(b.expense())));
        }
      }
    }

    return movements;
  }

  private Map<String, BigDecimal> cardInvoicePaymentsUntil(
      long userId, Set<Long> cardIds, LocalDate from, LocalDate to, LocalDate until) {
    List<Object[]> rows =
        em.createQuery(
                "select p.accountId, p.invoiceMonth, sum(p.amount) from InvoicePayment p"
                    + " where p.userId = :userId and p.accountId in :cards"
                    + " and p.invoiceMonth between :from and :to and p.paidAt <= :until"
                    + " group by p.accountId, p.invoiceMonth",
                Object[].class)
            .setParameter("userId", userId)
            .setParameter("cards", cardIds)
            .setParameter("from", from)
            .setParameter("to", to)
            .setParameter("until", until)
            .getResultList();
    Map<String, BigDecimal> map = new HashMap<>();
    for (Object[] r : rows) {
      map.put(r[0] + "|" + r[1], (BigDecimal) r[2]);
    }
    return map;
  }

  private static boolean affectsBalance(
      long accountId, AccountType accountType, CategoryType kind, AccountScope scope) {
    if (accountType == AccountType.STORE_CREDIT) {
      return kind == CategoryType.EXPENSE
          && (scope.holderFilter() == null || scope.allowedAccountIds().contains(accountId));
    }
    return scope.includedBalanceIds().contains(accountId);
  }

  private static BigDecimal transferNetDelta(
      long fromAccountId, long toAccountId, BigDecimal amount, AccountScope scope) {
    boolean fromIncluded = scope.includedBalanceIds().contains(fromAccountId);
    boolean toIncluded = scope.includedBalanceIds().contains(toAccountId);
    if (fromIncluded && !toIncluded) {
      return amount.negate();
    }
    if (!fromIncluded && toIncluded) {
      return amount;
    }
    return BigDecimal.ZERO;
  }

  private static LocalDate clampDate(LocalDate date, LocalDate min, LocalDate max) {
    if (date.isBefore(min)) {
      return min;
    }
    if (date.isAfter(max)) {
      return max;
    }
    return date;
  }

  private static BigDecimal scale(BigDecimal value) {
    return value.setScale(2, RoundingMode.HALF_UP);
  }
}
