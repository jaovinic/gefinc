package com.jvtech.gefinc.dashboard;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountHolderResolver;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.CategoryType;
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
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Saldo acumulado até hoje de cada conta bancária e de dinheiro (ativas e inativas): saldo inicial,
 * mais receitas recebidas, menos despesas pagas da própria conta, menos as saídas dos cartões
 * vinculados (despesas de cartão pagas individualmente e pagamentos de fatura), mais as
 * transferências recebidas e menos as enviadas, com data até hoje (transferência de data futura só
 * conta a partir dela). A transferência entre duas contas move saldo sem alterar a soma das duas.
 * Itens quitados por pagamento de fatura não entram de novo; receita legada em cartão é ignorada.
 * Saídas de cartão sem conta vinculada não debitam conta alguma e aparecem à parte. Todas as contas
 * voltam com o saldo real e as flags {@code active} e {@code includeInBalance}, mas o total soma
 * apenas as contas ativas incluídas no Saldo Geral: conta inativa ou fora do Saldo Geral não entra
 * no total, mesmo com saldo.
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

  @PersistenceContext private EntityManager em;

  private final AccountRepository accounts;
  private final InvoicePaymentRepository payments;
  private final TransferRepository transfers;
  private final IncomeSettlement incomeSettlement;
  private final Clock clock;

  BalanceService(
      AccountRepository accounts,
      InvoicePaymentRepository payments,
      TransferRepository transfers,
      IncomeSettlement incomeSettlement,
      Clock clock) {
    this.accounts = accounts;
    this.payments = payments;
    this.transfers = transfers;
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
    LocalDate today = LocalDate.now(clock);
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

    for (Object[] row : paidRows(userId, today)) {
      Account account = byId.get((Long) row[0]);
      Long paidFromAccountId = (Long) row[1];
      CategoryType kind = (CategoryType) row[2];
      BigDecimal sum = (BigDecimal) row[3];
      if (account.isCreditCard()) {
        if (kind == CategoryType.EXPENSE) {
          unlinked = debitCard(balance, account, sum, unlinked, holderType, byId);
        }
      } else if (account.isStoreCredit()) {
        if (kind == CategoryType.EXPENSE
            && paidFromAccountId != null
            && balance.containsKey(paidFromAccountId)) {
          balance.merge(paidFromAccountId, sum.negate(), BigDecimal::add);
        }
      } else if (account.holdsBalance()) {
        balance.merge(
            account.getId(), kind == CategoryType.INCOME ? sum : sum.negate(), BigDecimal::add);
      }
    }
    // Só contas que não são cartão têm saldo; transferência nunca envolve cartão (guarda do mapa).
    for (Object[] row : transfers.receivedUntil(userId, today)) {
      balance.computeIfPresent((Long) row[0], (id, current) -> current.add((BigDecimal) row[1]));
    }
    for (Object[] row : transfers.sentUntil(userId, today)) {
      balance.computeIfPresent(
          (Long) row[0], (id, current) -> current.subtract((BigDecimal) row[1]));
    }
    for (Object[] row : payments.sumsPaidUntil(userId, today)) {
      Account card = byId.get((Long) row[0]);
      unlinked = debitCard(balance, card, (BigDecimal) row[1], unlinked, holderType, byId);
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
    return new Balances(today, scale(total), list, scale(unlinked));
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

  private static BigDecimal scale(BigDecimal value) {
    return value.setScale(2, RoundingMode.UNNECESSARY);
  }
}
