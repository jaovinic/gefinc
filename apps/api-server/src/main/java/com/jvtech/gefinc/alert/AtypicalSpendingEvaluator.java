package com.jvtech.gefinc.alert;

import com.jvtech.gefinc.alert.AlertDtos.AlertCandidate;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Avalia gastos atípicos por categoria e por lançamento individual (split-aware, sem dupla
 * contagem), comparando o mês atual contra os 3 meses anteriores ({@code M-1..M-3}).
 */
@Component
public class AtypicalSpendingEvaluator {

  static final int HISTORY_MONTHS = 3;
  static final int MIN_CATEGORY_MONTHS = 2;
  static final BigDecimal MIN_CATEGORY_AVERAGE = new BigDecimal("50.00");
  static final BigDecimal CATEGORY_MULTIPLIER = new BigDecimal("1.50");

  static final int MIN_TX_HISTORY_COUNT = 3;
  static final BigDecimal MIN_TX_AMOUNT = new BigDecimal("100.00");
  static final BigDecimal TX_MULTIPLIER = new BigDecimal("2.50");

  private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");

  @PersistenceContext private EntityManager em;

  private final CategoryRepository categories;

  public AtypicalSpendingEvaluator(CategoryRepository categories) {
    this.categories = categories;
  }

  public List<AlertCandidate> evaluate(long userId, LocalDate today) {
    YearMonth currentMonth = YearMonth.from(today);
    YearMonth historyStart = currentMonth.minusMonths(HISTORY_MONTHS);
    YearMonth historyEnd = currentMonth.minusMonths(1);

    Map<Long, Category> expenseCategories =
        categories.findAllOfUserByType(userId, CategoryType.EXPENSE).stream()
            .collect(Collectors.toMap(Category::getId, Function.identity()));
    if (expenseCategories.isEmpty()) {
      return List.of();
    }

    List<AlertCandidate> candidates = new ArrayList<>();
    evaluateCategories(userId, currentMonth, historyStart, expenseCategories, candidates);
    evaluateTransactions(
        userId, currentMonth, historyStart, historyEnd, expenseCategories, candidates);
    return candidates;
  }

  private void evaluateCategories(
      long userId,
      YearMonth currentMonth,
      YearMonth historyStart,
      Map<Long, Category> expenseCategories,
      List<AlertCandidate> out) {
    LocalDate from = historyStart.atDay(1);
    LocalDate to = currentMonth.atDay(1);

    Map<Long, Map<YearMonth, BigDecimal>> totals = new HashMap<>();
    accumulateCategoryMonthRows(
        em.createQuery(
                "select t.categoryId, t.referenceMonth, sum(t.amount)"
                    + " from Transaction t, Category c"
                    + " where c.id = t.categoryId and c.userId = t.userId"
                    + " and c.type = :expense and t.userId = :userId"
                    + " and t.referenceMonth between :from and :to"
                    + " and not exists (select 1 from TransactionSplit s"
                    + " where s.transactionId = t.id and s.userId = t.userId)"
                    + " group by t.categoryId, t.referenceMonth",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("from", from)
            .setParameter("to", to)
            .getResultList(),
        totals);
    accumulateCategoryMonthRows(
        em.createQuery(
                "select s.categoryId, t.referenceMonth, sum(s.amount)"
                    + " from TransactionSplit s, Transaction t, Category c"
                    + " where s.transactionId = t.id and s.userId = t.userId"
                    + " and c.id = s.categoryId and c.userId = s.userId"
                    + " and c.type = :expense and t.userId = :userId"
                    + " and t.referenceMonth between :from and :to"
                    + " group by s.categoryId, t.referenceMonth",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("from", from)
            .setParameter("to", to)
            .getResultList(),
        totals);

    for (Map.Entry<Long, Map<YearMonth, BigDecimal>> entry : totals.entrySet()) {
      long categoryId = entry.getKey();
      Category category = expenseCategories.get(categoryId);
      if (category == null) {
        continue;
      }
      Map<YearMonth, BigDecimal> byMonth = entry.getValue();
      BigDecimal currentSpent = byMonth.getOrDefault(currentMonth, BigDecimal.ZERO);
      if (currentSpent.signum() <= 0) {
        continue;
      }

      BigDecimal histSum = BigDecimal.ZERO;
      int monthsWithSpending = 0;
      for (int i = 1; i <= HISTORY_MONTHS; i++) {
        BigDecimal past = byMonth.get(currentMonth.minusMonths(i));
        if (past != null && past.signum() > 0) {
          histSum = histSum.add(past);
          monthsWithSpending++;
        }
      }
      if (monthsWithSpending < MIN_CATEGORY_MONTHS) {
        continue;
      }
      BigDecimal average =
          histSum.divide(BigDecimal.valueOf(monthsWithSpending), 2, RoundingMode.HALF_UP);
      if (average.compareTo(MIN_CATEGORY_AVERAGE) < 0) {
        continue;
      }
      if (currentSpent.compareTo(average.multiply(CATEGORY_MULTIPLIER)) >= 0) {
        int pctAbove =
            currentSpent
                .subtract(average)
                .multiply(new BigDecimal("100"))
                .divide(average, 0, RoundingMode.HALF_UP)
                .intValue();
        out.add(
            new AlertCandidate(
                AlertType.ATYPICAL_CATEGORY_SPENDING,
                AlertSeverity.WARNING,
                "Gasto acima da média em " + category.getName(),
                String.format(
                    PT_BR,
                    "Seus gastos em %s estão em %s neste mês (%d%% acima da média recente de %s).",
                    category.getName(),
                    formatBrl(currentSpent),
                    pctAbove,
                    formatBrl(average)),
                "ATYPICAL_CATEGORY_SPENDING:" + categoryId + ":" + currentMonth,
                AlertResourceType.CATEGORY,
                categoryId,
                currentMonth));
      }
    }
  }

  private void evaluateTransactions(
      long userId,
      YearMonth currentMonth,
      YearMonth historyStart,
      YearMonth historyEnd,
      Map<Long, Category> expenseCategories,
      List<AlertCandidate> out) {
    LocalDate from = historyStart.atDay(1);
    LocalDate to = historyEnd.atDay(1);
    LocalDate currentRef = currentMonth.atDay(1);

    Map<Long, HistoryStats> statsByCategory = new HashMap<>();
    accumulateTxHistory(
        em.createQuery(
                "select t.categoryId, count(t.id), sum(t.amount)"
                    + " from Transaction t, Category c"
                    + " where c.id = t.categoryId and c.userId = t.userId"
                    + " and c.type = :expense and t.userId = :userId"
                    + " and t.referenceMonth between :from and :to"
                    + " and not exists (select 1 from TransactionSplit s"
                    + " where s.transactionId = t.id and s.userId = t.userId)"
                    + " group by t.categoryId",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("from", from)
            .setParameter("to", to)
            .getResultList(),
        statsByCategory);
    accumulateTxHistory(
        em.createQuery(
                "select s.categoryId, count(s.id), sum(s.amount)"
                    + " from TransactionSplit s, Transaction t, Category c"
                    + " where s.transactionId = t.id and s.userId = t.userId"
                    + " and c.id = s.categoryId and c.userId = s.userId"
                    + " and c.type = :expense and t.userId = :userId"
                    + " and t.referenceMonth between :from and :to"
                    + " group by s.categoryId",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("from", from)
            .setParameter("to", to)
            .getResultList(),
        statsByCategory);

    if (statsByCategory.isEmpty()) {
      return;
    }

    List<Object[]> currentItems = new ArrayList<>();
    currentItems.addAll(
        em.createQuery(
                "select t.id, t.categoryId, g.description, t.amount"
                    + " from Transaction t, TransactionGroup g, Category c"
                    + " where g.id = t.groupId and g.userId = t.userId"
                    + " and c.id = t.categoryId and c.userId = t.userId"
                    + " and c.type = :expense and t.userId = :userId"
                    + " and t.referenceMonth = :currentRef"
                    + " and t.amount >= :minAmount"
                    + " and not exists (select 1 from TransactionSplit s"
                    + " where s.transactionId = t.id and s.userId = t.userId)",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("currentRef", currentRef)
            .setParameter("minAmount", MIN_TX_AMOUNT)
            .getResultList());
    currentItems.addAll(
        em.createQuery(
                "select t.id, s.categoryId, g.description, s.amount"
                    + " from TransactionSplit s, Transaction t, TransactionGroup g, Category c"
                    + " where s.transactionId = t.id and s.userId = t.userId"
                    + " and g.id = t.groupId and g.userId = t.userId"
                    + " and c.id = s.categoryId and c.userId = s.userId"
                    + " and c.type = :expense and t.userId = :userId"
                    + " and t.referenceMonth = :currentRef"
                    + " and s.amount >= :minAmount",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("currentRef", currentRef)
            .setParameter("minAmount", MIN_TX_AMOUNT)
            .getResultList());

    Map<Long, AlertCandidate> bestByTxId = new LinkedHashMap<>();
    for (Object[] row : currentItems) {
      long txId = (Long) row[0];
      long categoryId = (Long) row[1];
      String description = (String) row[2];
      BigDecimal amount = (BigDecimal) row[3];

      Category category = expenseCategories.get(categoryId);
      HistoryStats stats = statsByCategory.get(categoryId);
      if (category == null || stats == null || stats.count() < MIN_TX_HISTORY_COUNT) {
        continue;
      }
      BigDecimal avg = stats.average();
      if (avg.signum() <= 0) {
        continue;
      }
      if (amount.compareTo(MIN_TX_AMOUNT) >= 0
          && amount.compareTo(avg.multiply(TX_MULTIPLIER)) >= 0) {
        bestByTxId.putIfAbsent(
            txId,
            new AlertCandidate(
                AlertType.ATYPICAL_TRANSACTION,
                AlertSeverity.WARNING,
                "Lançamento fora do padrão em " + category.getName(),
                String.format(
                    PT_BR,
                    "\"%s\" (%s) está bem acima da média de %s por lançamento em %s.",
                    description,
                    formatBrl(amount),
                    formatBrl(avg),
                    category.getName()),
                "ATYPICAL_TRANSACTION:" + txId,
                AlertResourceType.TRANSACTION,
                txId,
                currentMonth));
      }
    }
    out.addAll(bestByTxId.values());
  }

  private static void accumulateCategoryMonthRows(
      List<Object[]> rows, Map<Long, Map<YearMonth, BigDecimal>> target) {
    for (Object[] row : rows) {
      long categoryId = (Long) row[0];
      YearMonth ym = YearMonth.from((LocalDate) row[1]);
      BigDecimal amount = (BigDecimal) row[2];
      target.computeIfAbsent(categoryId, k -> new HashMap<>()).merge(ym, amount, BigDecimal::add);
    }
  }

  private static void accumulateTxHistory(List<Object[]> rows, Map<Long, HistoryStats> target) {
    for (Object[] row : rows) {
      long categoryId = (Long) row[0];
      long count = (Long) row[1];
      BigDecimal sum = (BigDecimal) row[2];
      target.merge(categoryId, new HistoryStats(count, sum), HistoryStats::add);
    }
  }

  private record HistoryStats(long count, BigDecimal sum) {
    HistoryStats add(HistoryStats other) {
      return new HistoryStats(count + other.count, sum.add(other.sum));
    }

    BigDecimal average() {
      return count <= 0
          ? BigDecimal.ZERO
          : sum.divide(BigDecimal.valueOf(count), 2, RoundingMode.HALF_UP);
    }
  }

  private static String formatBrl(BigDecimal value) {
    return NumberFormat.getCurrencyInstance(PT_BR).format(value);
  }
}
