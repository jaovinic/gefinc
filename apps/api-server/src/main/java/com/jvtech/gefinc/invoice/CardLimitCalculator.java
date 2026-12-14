package com.jvtech.gefinc.invoice;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.transaction.TransactionRepository;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Calcula o limite comprometido e disponível de cartões de crédito considerando todos os meses
 * (faturas em atraso, fatura aberta e parcelas futuras).
 */
@Component
public class CardLimitCalculator {

  private static final BigDecimal ZERO = BigDecimal.ZERO.setScale(2, RoundingMode.UNNECESSARY);

  private final TransactionRepository transactions;
  private final InvoicePaymentRepository payments;

  public CardLimitCalculator(
      TransactionRepository transactions, InvoicePaymentRepository payments) {
    this.transactions = transactions;
    this.payments = payments;
  }

  /**
   * Limite comprometido por cartão em lote (no máximo 2 consultas; 0 quando a lista está vazia).
   */
  public Map<Long, BigDecimal> usedLimits(long userId, Collection<Long> cardIds) {
    if (cardIds == null || cardIds.isEmpty()) {
      return Map.of();
    }
    Map<Long, BigDecimal> committed = new HashMap<>();
    for (Object[] row : transactions.cardCommittedTotals(userId, cardIds)) {
      long accountId = (Long) row[0];
      BigDecimal total = nonNull((BigDecimal) row[1]);
      BigDecimal paidIndividually = nonNull((BigDecimal) row[2]);
      committed.put(accountId, total.subtract(paidIndividually));
    }
    Map<Long, BigDecimal> paidByInvoice = new HashMap<>();
    for (Object[] row : payments.sumsByAccounts(userId, cardIds)) {
      paidByInvoice.put((Long) row[0], nonNull((BigDecimal) row[1]));
    }
    Map<Long, BigDecimal> result = new HashMap<>();
    for (Long cardId : cardIds) {
      BigDecimal remaining =
          committed
              .getOrDefault(cardId, ZERO)
              .subtract(paidByInvoice.getOrDefault(cardId, ZERO))
              .max(ZERO);
      result.put(cardId, scale(remaining));
    }
    return result;
  }

  /** Limite comprometido de um único cartão. */
  public BigDecimal usedLimit(long userId, long cardId) {
    return usedLimits(userId, List.of(cardId)).getOrDefault(cardId, ZERO);
  }

  /**
   * Constrói o snapshot de limite para a conta; contas fora de {@code CREDIT_CARD} têm tudo nulo.
   */
  public static LimitSnapshot snapshot(Account account, BigDecimal usedLimit) {
    if (!account.isCreditCard()) {
      return LimitSnapshot.NONE;
    }
    BigDecimal used = scale(usedLimit == null ? ZERO : usedLimit.max(ZERO));
    BigDecimal creditLimit =
        account.getCreditLimit() == null ? null : scale(account.getCreditLimit());
    BigDecimal available = creditLimit == null ? null : scale(creditLimit.subtract(used));
    return new LimitSnapshot(creditLimit, used, available);
  }

  private static BigDecimal nonNull(BigDecimal value) {
    return value == null ? ZERO : value;
  }

  private static BigDecimal scale(BigDecimal value) {
    return value.setScale(2, RoundingMode.UNNECESSARY);
  }

  public record LimitSnapshot(
      BigDecimal creditLimit, BigDecimal usedLimit, BigDecimal availableLimit) {

    public static final LimitSnapshot NONE = new LimitSnapshot(null, null, null);

    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "LimitSnapshot[REDACTED]";
    }
  }
}
