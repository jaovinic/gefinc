package com.jvtech.gefinc.dashboard;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountHolderResolver;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.dashboard.CashflowService.DailyMovement;
import com.jvtech.gefinc.goal.GoalContributionRepository;
import com.jvtech.gefinc.invoice.InvoicePaymentRepository;
import com.jvtech.gefinc.transaction.IncomeSettlement;
import com.jvtech.gefinc.transaction.TransactionStatus;
import com.jvtech.gefinc.transfer.TransferRepository;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Saldo acumulado até hoje de cada conta bancária e de dinheiro (ativas e inativas): saldo inicial,
 * mais receitas recebidas, menos despesas pagas da própria conta, menos as saídas dos cartões
 * vinculados (despesas de cartão pagas individualmente e pagamentos de fatura), mais as
 * transferências recebidas e menos as enviadas, com data até hoje (transferência de data futura só
 * conta a partir dela). A transferência entre duas contas move saldo sem alterar a soma das duas.
 * Aportes em metas debitam a conta de origem e resgates a creditam (razão {@code
 * goal_contributions} com financiamento de conta); o valor guardado em meta não soma no saldo.
 * Itens quitados por pagamento de fatura não entram de novo; receita legada em cartão é ignorada.
 * Saídas de cartão sem conta vinculada não debitam conta alguma e aparecem à parte. Todas as contas
 * voltam com o saldo real e as flags {@code active} e {@code includeInBalance}, mas o total soma
 * apenas as contas ativas incluídas no Saldo Geral: conta inativa ou fora do Saldo Geral não entra
 * no total, mesmo com saldo.
 *
 * <p>O histórico ({@link #realized}) recalcula o passado com as flags atuais de cada conta
 * (titular, {@code active} e {@code includeInBalance}), que não têm histórico; o saldo inicial não
 * tem data e vale desde sempre.
 */
@Service
public class BalanceService {

  public record AccountBalance(
      long accountId,
      String name,
      AccountType type,
      boolean active,
      boolean includeInBalance,
      BigDecimal balance,
      BigDecimal openingBalance) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "AccountBalance[REDACTED]";
    }
  }

  public record Balances(
      LocalDate asOf,
      BigDecimal total,
      List<AccountBalance> accounts,
      BigDecimal unlinkedCardPayments) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Balances[REDACTED]";
    }
  }

  /** Saldo no início do período e o que entrou e saiu em cada dia com movimento. */
  record Realized(BigDecimal openingBalance, Map<LocalDate, DailyMovement> days) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Realized[REDACTED]";
    }
  }

  @PersistenceContext private EntityManager em;

  private final AccountRepository accounts;
  private final InvoicePaymentRepository payments;
  private final TransferRepository transfers;
  private final GoalContributionRepository goalContributions;
  private final IncomeSettlement incomeSettlement;
  private final Clock clock;

  BalanceService(
      AccountRepository accounts,
      InvoicePaymentRepository payments,
      TransferRepository transfers,
      GoalContributionRepository goalContributions,
      IncomeSettlement incomeSettlement,
      Clock clock) {
    this.accounts = accounts;
    this.payments = payments;
    this.transfers = transfers;
    this.goalContributions = goalContributions;
    this.incomeSettlement = incomeSettlement;
    this.clock = clock;
  }

  @Transactional
  public Balances balances(long userId) {
    return balances(userId, null);
  }

  @Transactional
  public Balances balances(long userId, HolderType holderType) {
    incomeSettlement.settleDue(userId);
    return balancesAsOf(userId, holderType, LocalDate.now(clock));
  }

  /** Saldo no fim do dia {@code asOf} (hoje ou passado), com as flags atuais das contas. */
  @Transactional
  public Balances balancesAt(long userId, HolderType holderType, LocalDate asOf) {
    incomeSettlement.settleDue(userId);
    return balancesAsOf(userId, holderType, asOf);
  }

  /**
   * Saldo realizado de hoje de uma conta (sem pendências nem datas futuras), <b>sem</b> liquidar
   * receitas: quem chama já fez {@code settleDue} antes de carregar entidades e travar linhas.
   * Serve às operações de meta, que verificam o saldo com a conta travada.
   */
  @Transactional
  public BigDecimal balanceOfToday(long userId, long accountId) {
    return balancesAsOf(userId, null, LocalDate.now(clock)).accounts().stream()
        .filter(a -> a.accountId() == accountId)
        .map(AccountBalance::balance)
        .findFirst()
        .orElseThrow(() -> ApiException.notFound("Conta não encontrada."));
  }

  /**
   * Saldo geral no fim do dia anterior a {@code first} e, por dia de {@code first} a {@code last}
   * (inclusive, no máximo hoje), o que entrou e saiu dele. Só as contas do total atual contam;
   * transferência entre duas delas não é entrada nem saída. O número de consultas não depende do
   * tamanho do período.
   */
  @Transactional
  Realized realized(long userId, HolderType holderType, LocalDate first, LocalDate last) {
    incomeSettlement.settleDue(userId);
    Balances start = balancesAsOf(userId, holderType, first.minusDays(1));
    Set<Long> included =
        start.accounts().stream()
            .filter(a -> a.active() && a.includeInBalance())
            .map(AccountBalance::accountId)
            .collect(Collectors.toSet());
    Map<Long, Account> byId = new HashMap<>();
    accounts.findAllOfUser(userId).forEach(a -> byId.put(a.getId(), a));
    Map<LocalDate, DailyMovement> days = new HashMap<>();

    for (Object[] row : paidRowsByDay(userId, first, last)) {
      Account account = byId.get((Long) row[0]);
      Long target = debitedAccount(account, (Long) row[1]);
      if (target != null && included.contains(target)) {
        post(days, (LocalDate) row[4], signed(account, (CategoryType) row[2], (BigDecimal) row[3]));
      }
    }
    for (Object[] row : payments.sumsPaidBetween(userId, first, last)) {
      Long bank = byId.get((Long) row[0]).getBankAccountId();
      if (bank != null && included.contains(bank)) {
        post(days, (LocalDate) row[1], ((BigDecimal) row[2]).negate());
      }
    }
    for (Object[] row : transfers.sumsBetween(userId, first, last)) {
      boolean fromIncluded = included.contains((Long) row[0]);
      boolean toIncluded = included.contains((Long) row[1]);
      if (fromIncluded != toIncluded) {
        BigDecimal amount = (BigDecimal) row[3];
        post(days, (LocalDate) row[2], toIncluded ? amount : amount.negate());
      }
    }
    for (Object[] row : goalContributions.sumsByAccountAndDay(userId, first, last)) {
      if (included.contains((Long) row[0])) {
        BigDecimal deposits = (BigDecimal) row[2];
        BigDecimal withdrawals = (BigDecimal) row[3];
        // Aporte é saída e resgate é entrada, sem compensar um ao outro no mesmo dia.
        if (deposits.signum() > 0) {
          post(days, (LocalDate) row[1], deposits.negate());
        }
        if (withdrawals.signum() < 0) {
          post(days, (LocalDate) row[1], withdrawals.negate());
        }
      }
    }
    return new Realized(start.total(), days);
  }

  private Balances balancesAsOf(long userId, HolderType holderType, LocalDate asOf) {
    List<Account> all = accounts.findAllOfUser(userId);
    Map<Long, Account> byId = new HashMap<>();
    all.forEach(a -> byId.put(a.getId(), a));

    Map<Long, BigDecimal> balance = new HashMap<>();
    for (Account a : all) {
      if (a.holdsBalance()) {
        balance.put(a.getId(), a.getOpeningBalance());
      }
    }
    BigDecimal unlinked = BigDecimal.ZERO;

    for (Object[] row : paidRows(userId, asOf)) {
      Account account = byId.get((Long) row[0]);
      BigDecimal delta = signed(account, (CategoryType) row[2], (BigDecimal) row[3]);
      if (delta.signum() == 0) {
        continue;
      }
      if (account.isCreditCard()) {
        unlinked = debitCard(balance, account, delta.negate(), unlinked, holderType, byId);
      } else {
        Long target = debitedAccount(account, (Long) row[1]);
        if (target != null) {
          balance.computeIfPresent(target, (id, current) -> current.add(delta));
        }
      }
    }
    // Só contas que não são cartão têm saldo; transferência nunca envolve cartão (guarda do mapa).
    for (Object[] row : transfers.receivedUntil(userId, asOf)) {
      balance.computeIfPresent((Long) row[0], (id, current) -> current.add((BigDecimal) row[1]));
    }
    for (Object[] row : transfers.sentUntil(userId, asOf)) {
      balance.computeIfPresent(
          (Long) row[0], (id, current) -> current.subtract((BigDecimal) row[1]));
    }
    for (Object[] row : payments.sumsPaidUntil(userId, asOf)) {
      Account card = byId.get((Long) row[0]);
      unlinked = debitCard(balance, card, (BigDecimal) row[1], unlinked, holderType, byId);
    }
    // Aporte (positivo) debita a conta e resgate (negativo) a credita; só contas de saldo têm
    // linha.
    for (Object[] row : goalContributions.sumsByAccountUntil(userId, asOf)) {
      balance.computeIfPresent(
          (Long) row[0], (id, current) -> current.subtract((BigDecimal) row[1]));
    }

    List<AccountBalance> list =
        all.stream()
            .filter(Account::holdsBalance)
            .filter(a -> AccountHolderResolver.matches(a, holderType, byId))
            .map(
                a ->
                    new AccountBalance(
                        a.getId(),
                        a.getName(),
                        a.getType(),
                        a.isActive(),
                        a.isIncludeInBalance(),
                        scale(balance.get(a.getId())),
                        scale(a.getOpeningBalance())))
            .toList();
    BigDecimal total =
        list.stream()
            .filter(a -> a.active() && a.includeInBalance())
            .map(AccountBalance::balance)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
    return new Balances(asOf, scale(total), list, scale(unlinked));
  }

  /**
   * Conta cujo saldo o item pago movimenta: o cartão debita a conta vinculada, o crediário a conta
   * pagadora e os demais a própria conta. {@code null} quando nenhuma.
   */
  private static Long debitedAccount(Account account, Long paidFromAccountId) {
    if (account.isCreditCard()) {
      return account.getBankAccountId();
    }
    return account.isStoreCredit() ? paidFromAccountId : account.getId();
  }

  /** Valor com sinal; zero para o que não movimenta saldo (receita em cartão ou crediário). */
  private static BigDecimal signed(Account account, CategoryType kind, BigDecimal sum) {
    if (kind == CategoryType.INCOME) {
      return account.holdsBalance() ? sum : BigDecimal.ZERO;
    }
    return sum.negate();
  }

  private static void post(Map<LocalDate, DailyMovement> days, LocalDate date, BigDecimal delta) {
    DailyMovement movement =
        delta.signum() >= 0
            ? new DailyMovement(delta, BigDecimal.ZERO)
            : new DailyMovement(BigDecimal.ZERO, delta.negate());
    days.merge(date, movement, DailyMovement::add);
  }

  /** Debita a conta vinculada ao cartão; sem vínculo (ou com vínculo ausente) vai para a parte. */
  private static BigDecimal debitCard(
      Map<Long, BigDecimal> balance,
      Account card,
      BigDecimal amount,
      BigDecimal unlinked,
      HolderType holderType,
      Map<Long, Account> byId) {
    Long bank = card.getBankAccountId();
    if (bank != null && balance.containsKey(bank)) {
      balance.merge(bank, amount.negate(), BigDecimal::add);
      return unlinked;
    }
    if (AccountHolderResolver.matches(card, holderType, byId)) {
      return unlinked.add(amount);
    }
    return unlinked;
  }

  /**
   * Linhas {@code [accountId, paidFromAccountId, tipoDaCategoria, soma]} dos itens pagos até hoje
   * que não foram quitados por pagamento de fatura.
   */
  private List<Object[]> paidRows(long userId, LocalDate today) {
    return em.createQuery(
            "select t.accountId, t.paidFromAccountId, c.type, sum(t.amount)"
                + " from Transaction t, Category c where c.id = t.categoryId and c.userId = t.userId"
                + " and t.userId = :userId and t.status = :paid and t.settledByPaymentId is null"
                + " and t.paymentDate <= :today"
                + " group by t.accountId, t.paidFromAccountId, c.type",
            Object[].class)
        .setParameter("userId", userId)
        .setParameter("paid", TransactionStatus.PAID)
        .setParameter("today", today)
        .getResultList();
  }

  /** Como {@link #paidRows}, mas só do período e com a data de pagamento na última posição. */
  private List<Object[]> paidRowsByDay(long userId, LocalDate first, LocalDate last) {
    return em.createQuery(
            "select t.accountId, t.paidFromAccountId, c.type, sum(t.amount), t.paymentDate"
                + " from Transaction t, Category c where c.id = t.categoryId and c.userId = t.userId"
                + " and t.userId = :userId and t.status = :paid and t.settledByPaymentId is null"
                + " and t.paymentDate between :first and :last"
                + " group by t.accountId, t.paidFromAccountId, c.type, t.paymentDate",
            Object[].class)
        .setParameter("userId", userId)
        .setParameter("paid", TransactionStatus.PAID)
        .setParameter("first", first)
        .setParameter("last", last)
        .getResultList();
  }

  private static BigDecimal scale(BigDecimal value) {
    return value.setScale(2, RoundingMode.UNNECESSARY);
  }
}
