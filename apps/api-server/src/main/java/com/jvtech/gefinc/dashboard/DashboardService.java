package com.jvtech.gefinc.dashboard;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountHolderResolver;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.invoice.InvoiceBalanceGuard;
import com.jvtech.gefinc.invoice.InvoicePaymentRepository;
import com.jvtech.gefinc.transaction.IncomeSettlement;
import com.jvtech.gefinc.transaction.TransactionRepository;
import com.jvtech.gefinc.transaction.TransactionStatus;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Painel do mês, sempre por mês de vencimento (FR-029 e FR-030). Os totais de despesa e os gráficos
 * de gastos consideram só despesas; as receitas entram à parte, em {@code totalIncome}, {@code
 * totalReceived} e no gráfico {@code byIncomeCategory}.
 *
 * <ul>
 *   <li><b>Total do Mês</b>: despesas com vencimento no mês.
 *   <li><b>Total Pago</b>: itens pagos individualmente mais pagamentos das faturas que vencem no
 *       mês; itens quitados por pagamento de fatura não entram de novo.
 *   <li><b>Total a Vencer</b>: restante das faturas de cartão e despesas pendentes de outras contas
 *       com vencimento de hoje em diante; <b>Atrasado</b>: o mesmo com vencimento anterior a hoje.
 *   <li><b>Receitas</b>: total com vencimento no mês e quanto já entrou na conta (receita com
 *       vencimento até hoje entra automaticamente). O saldo das contas fica em {@code GET
 *       /balances}.
 * </ul>
 */
@Service
public class DashboardService {

  public record CategoryAmount(long categoryId, String name, String colorHex, BigDecimal amount) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "CategoryAmount[REDACTED]";
    }
  }

  public record CardAmount(long accountId, String name, BigDecimal amount) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "CardAmount[REDACTED]";
    }
  }

  public record StoreCreditAmount(long accountId, String name, BigDecimal amount) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "StoreCreditAmount[REDACTED]";
    }
  }

  public record InterHolderTransfers(BigDecimal inflow, BigDecimal outflow, BigDecimal net) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "InterHolderTransfers[REDACTED]";
    }
  }

  public record Dashboard(
      YearMonth month,
      BigDecimal totalMonth,
      BigDecimal totalToDue,
      BigDecimal totalPaid,
      BigDecimal overdueTotal,
      BigDecimal totalIncome,
      BigDecimal totalReceived,
      List<CategoryAmount> byCategory,
      List<CardAmount> byCard,
      List<StoreCreditAmount> byStoreCredit,
      List<CategoryAmount> byIncomeCategory,
      InterHolderTransfers interHolderTransfers) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Dashboard[REDACTED]";
    }
  }

  @PersistenceContext private EntityManager em;

  private final AccountRepository accounts;
  private final CategoryRepository categories;
  private final TransactionRepository transactions;
  private final InvoicePaymentRepository payments;
  private final InvoiceBalanceGuard guard;
  private final Clock clock;
  private final IncomeSettlement incomeSettlement;

  DashboardService(
      AccountRepository accounts,
      CategoryRepository categories,
      TransactionRepository transactions,
      InvoicePaymentRepository payments,
      InvoiceBalanceGuard guard,
      Clock clock,
      IncomeSettlement incomeSettlement) {
    this.accounts = accounts;
    this.categories = categories;
    this.transactions = transactions;
    this.payments = payments;
    this.guard = guard;
    this.clock = clock;
    this.incomeSettlement = incomeSettlement;
  }

  @Transactional
  public Dashboard dashboard(long userId, YearMonth month) {
    return dashboard(userId, month, null);
  }

  @Transactional
  public Dashboard dashboard(long userId, YearMonth month, HolderType holderType) {
    incomeSettlement.settleDue(userId);
    LocalDate first = month.atDay(1);
    LocalDate today = LocalDate.now(clock);
    Map<Long, Account> accountsById =
        accounts.findAllOfUser(userId).stream()
            .collect(Collectors.toMap(Account::getId, Function.identity()));
    Map<Long, Category> categoriesById =
        categories.findAllOfUser(userId).stream()
            .collect(Collectors.toMap(Category::getId, Function.identity()));

    BigDecimal totalMonth = BigDecimal.ZERO;
    BigDecimal totalPaid = BigDecimal.ZERO;
    BigDecimal toDue = BigDecimal.ZERO;
    BigDecimal overdue = BigDecimal.ZERO;
    Map<Long, BigDecimal> byCategory = new HashMap<>();
    Map<Long, BigDecimal> byCard = new HashMap<>();
    Map<Long, BigDecimal> byStoreCredit = new HashMap<>();

    for (Object[] row : expenseRows(userId, first)) {
      long accountId = (Long) row[0];
      long categoryId = (Long) row[1];
      TransactionStatus status = (TransactionStatus) row[2];
      LocalDate dueDate = (LocalDate) row[3];
      BigDecimal sum = (BigDecimal) row[4];
      boolean settledByInvoice = (Boolean) row[5];
      Account account = accountsById.get(accountId);
      if (!AccountHolderResolver.matches(account, holderType, accountsById)) {
        continue;
      }

      totalMonth = totalMonth.add(sum);
      byCategory.merge(categoryId, sum, BigDecimal::add);
      if (account.isCreditCard()) {
        byCard.merge(accountId, sum, BigDecimal::add);
      } else if (account.isStoreCredit()) {
        byStoreCredit.merge(accountId, sum, BigDecimal::add);
      }
      if (status == TransactionStatus.PAID && !settledByInvoice) {
        totalPaid = totalPaid.add(sum);
      } else if (status == TransactionStatus.PENDING && !account.isCreditCard()) {
        if (dueDate.isBefore(today)) {
          overdue = overdue.add(sum);
        } else {
          toDue = toDue.add(sum);
        }
      }
    }

    // Faturas de cartão: o restante (já descontados itens pagos e pagamentos) vai para "a vencer"
    // ou "atrasado".
    List<Long> cardIds = new ArrayList<>(byCard.keySet());
    if (!cardIds.isEmpty()) {
      for (Long cardId : cardIds) {
        BigDecimal remaining = guard.amounts(userId, cardId, first).remaining();
        LocalDate due = transactions.invoiceLatestDueDate(userId, cardId, first);
        if (remaining.signum() > 0 && due != null) {
          if (due.isBefore(today)) {
            overdue = overdue.add(remaining);
          } else {
            toDue = toDue.add(remaining);
          }
        }
      }
    }
    List<Long> allCardIds =
        accountsById.values().stream()
            .filter(Account::isCreditCard)
            .filter(a -> AccountHolderResolver.matches(a, holderType, accountsById))
            .map(Account::getId)
            .toList();
    if (!allCardIds.isEmpty()) {
      for (Object[] row : payments.sumsByMonth(userId, allCardIds, first, first)) {
        totalPaid = totalPaid.add((BigDecimal) row[2]);
      }
    }

    // Mesma regra de /balances: só receita em conta (não cartão); recebida = paga até hoje.
    BigDecimal totalIncome = BigDecimal.ZERO;
    BigDecimal totalReceived = BigDecimal.ZERO;
    Map<Long, BigDecimal> byIncomeCategory = new HashMap<>();
    for (Object[] row : incomeRows(userId, first, today)) {
      Account account = accountsById.get((Long) row[0]);
      if (!AccountHolderResolver.matches(account, holderType, accountsById)) {
        continue;
      }
      long categoryId = (Long) row[1];
      BigDecimal sum = (BigDecimal) row[2];
      byIncomeCategory.merge(categoryId, sum, BigDecimal::add);
      totalIncome = totalIncome.add(sum);
      totalReceived = totalReceived.add((BigDecimal) row[3]);
    }

    InterHolderTransfers interHolder =
        holderType == null ? null : interHolderTransfers(userId, month, holderType, accountsById);

    List<CategoryAmount> categoryList = categoryAmounts(byCategory, categoriesById);
    List<CardAmount> cardList =
        byCard.entrySet().stream()
            .map(
                e ->
                    new CardAmount(
                        e.getKey(), accountsById.get(e.getKey()).getName(), scale(e.getValue())))
            .sorted(
                Comparator.comparing(CardAmount::amount).reversed().thenComparing(CardAmount::name))
            .toList();
    List<StoreCreditAmount> storeCreditList =
        byStoreCredit.entrySet().stream()
            .map(
                e ->
                    new StoreCreditAmount(
                        e.getKey(), accountsById.get(e.getKey()).getName(), scale(e.getValue())))
            .sorted(
                Comparator.comparing(StoreCreditAmount::amount)
                    .reversed()
                    .thenComparing(StoreCreditAmount::name))
            .toList();
    return new Dashboard(
        month,
        scale(totalMonth),
        scale(toDue),
        scale(totalPaid),
        scale(overdue),
        scale(totalIncome),
        scale(totalReceived),
        categoryList,
        cardList,
        storeCreditList,
        categoryAmounts(byIncomeCategory, categoriesById),
        interHolder);
  }

  /** Resumo de transferências entre contas PF e PJ no mês para o titular selecionado. */
  private InterHolderTransfers interHolderTransfers(
      long userId, YearMonth month, HolderType holderType, Map<Long, Account> accountsById) {
    List<Object[]> rows =
        em.createQuery(
                "select t.fromAccountId, t.toAccountId, t.amount from AccountTransfer t"
                    + " where t.userId = :userId and t.transferDate between :from and :to",
                Object[].class)
            .setParameter("userId", userId)
            .setParameter("from", month.atDay(1))
            .setParameter("to", month.atEndOfMonth())
            .getResultList();
    BigDecimal inflow = BigDecimal.ZERO;
    BigDecimal outflow = BigDecimal.ZERO;
    for (Object[] r : rows) {
      HolderType fromHolder =
          AccountHolderResolver.resolve(accountsById.get((Long) r[0]), accountsById);
      HolderType toHolder =
          AccountHolderResolver.resolve(accountsById.get((Long) r[1]), accountsById);
      if (fromHolder == null || toHolder == null || fromHolder == toHolder) {
        continue;
      }
      BigDecimal amount = (BigDecimal) r[2];
      if (toHolder == holderType) {
        inflow = inflow.add(amount);
      } else if (fromHolder == holderType) {
        outflow = outflow.add(amount);
      }
    }
    return new InterHolderTransfers(scale(inflow), scale(outflow), scale(inflow.subtract(outflow)));
  }

  /** Valores por categoria, do maior para o menor (empate pelo nome). */
  private static List<CategoryAmount> categoryAmounts(
      Map<Long, BigDecimal> sums, Map<Long, Category> categoriesById) {
    return sums.entrySet().stream()
        .map(
            e -> {
              Category c = categoriesById.get(e.getKey());
              return new CategoryAmount(
                  c.getId(), c.getName(), c.getColorHex(), scale(e.getValue()));
            })
        .sorted(
            Comparator.comparing(CategoryAmount::amount)
                .reversed()
                .thenComparing(CategoryAmount::name))
        .toList();
  }

  /**
   * Despesas do mês agrupadas por conta, categoria, status, vencimento e se foram quitadas pela
   * fatura.
   */
  private List<Object[]> expenseRows(long userId, LocalDate month) {
    return em.createQuery(
            "select t.accountId, t.categoryId, t.status, t.dueDate, sum(t.amount),"
                + " case when t.settledByPaymentId is null then false else true end"
                + " from Transaction t, Category c where c.id = t.categoryId and c.userId = t.userId"
                + " and c.type = :expense and t.userId = :userId and t.referenceMonth = :month"
                + " group by t.accountId, t.categoryId, t.status, t.dueDate,"
                + " case when t.settledByPaymentId is null then false else true end",
            Object[].class)
        .setParameter("expense", CategoryType.EXPENSE)
        .setParameter("userId", userId)
        .setParameter("month", month)
        .getResultList();
  }

  /**
   * Receitas do mês em contas que não são cartão, por conta e categoria: linhas {@code [conta,
   * categoria, total, recebidoAteHoje]}. Receita legada em cartão é ignorada.
   */
  private List<Object[]> incomeRows(long userId, LocalDate month, LocalDate today) {
    return em.createQuery(
            "select t.accountId, t.categoryId, sum(t.amount),"
                + " coalesce(sum(case when t.status = :paid and t.paymentDate <= :today"
                + " then t.amount else 0 end), 0)"
                + " from Transaction t, Category c, Account a"
                + " where c.id = t.categoryId and c.userId = t.userId"
                + " and a.id = t.accountId and a.userId = t.userId"
                + " and a.type in (:balanceTypes)"
                + " and c.type = :income and t.userId = :userId and t.referenceMonth = :month"
                + " group by t.accountId, t.categoryId",
            Object[].class)
        .setParameter("paid", TransactionStatus.PAID)
        .setParameter("today", today)
        .setParameter("balanceTypes", List.of(AccountType.CHECKING, AccountType.CASH))
        .setParameter("income", CategoryType.INCOME)
        .setParameter("userId", userId)
        .setParameter("month", month)
        .getResultList();
  }

  private static BigDecimal scale(BigDecimal value) {
    return value.setScale(2, java.math.RoundingMode.UNNECESSARY);
  }
}
