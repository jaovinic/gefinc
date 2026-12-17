package com.jvtech.gefinc.budget;

import com.jvtech.gefinc.alert.FinancialDataChangedEvent;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Orçamentos mensais (tetos de gasto) por categoria de despesa. Suporta orçamento recorrente padrão
 * ({@code referenceMonth == null}) e sobrescrita pontual por mês ({@code referenceMonth != null}).
 */
@Service
public class BudgetService {

  private static final BigDecimal HUNDRED = new BigDecimal("100");
  private static final BigDecimal WARNING_THRESHOLD = new BigDecimal("80");

  public record CategoryBudgetItem(
      long categoryId,
      String categoryName,
      String colorHex,
      BigDecimal limitAmount,
      BigDecimal spentAmount,
      BigDecimal remainingAmount,
      double usagePercent,
      BudgetStatus status,
      BudgetScope scope,
      boolean hasDefault,
      BigDecimal defaultLimitAmount,
      YearMonth referenceMonth) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "CategoryBudgetItem[REDACTED]";
    }
  }

  public record BudgetsSummary(
      YearMonth month,
      BigDecimal totalBudgeted,
      BigDecimal totalSpent,
      BigDecimal totalRemaining,
      double usagePercent,
      BudgetStatus status,
      List<CategoryBudgetItem> items) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "BudgetsSummary[REDACTED]";
    }
  }

  @PersistenceContext private EntityManager em;

  private final CategoryBudgetRepository budgets;
  private final CategoryRepository categories;
  private final Clock clock;
  private final ApplicationEventPublisher events;

  public BudgetService(
      CategoryBudgetRepository budgets, CategoryRepository categories, Clock clock) {
    this(budgets, categories, clock, event -> {});
  }

  @Autowired
  public BudgetService(
      CategoryBudgetRepository budgets,
      CategoryRepository categories,
      Clock clock,
      ApplicationEventPublisher events) {
    this.budgets = budgets;
    this.categories = categories;
    this.clock = clock;
    this.events = events;
  }

  @Transactional(readOnly = true)
  public BudgetsSummary summary(long userId, YearMonth month) {
    LocalDate firstDay = month.atDay(1);

    Map<Long, Category> expenseCategories =
        categories.findAllOfUserByType(userId, CategoryType.EXPENSE).stream()
            .collect(Collectors.toMap(Category::getId, Function.identity()));

    Map<Long, CategoryBudget> defaultsByCategory =
        budgets.findAllByUserIdAndReferenceMonthIsNull(userId).stream()
            .collect(Collectors.toMap(CategoryBudget::getCategoryId, Function.identity()));

    Map<Long, CategoryBudget> monthlyByCategory =
        budgets.findAllByUserIdAndReferenceMonth(userId, firstDay).stream()
            .collect(Collectors.toMap(CategoryBudget::getCategoryId, Function.identity()));

    Set<Long> budgetedIds = new LinkedHashSet<>();
    budgetedIds.addAll(monthlyByCategory.keySet());
    budgetedIds.addAll(defaultsByCategory.keySet());

    Map<Long, BigDecimal> spentByCategory =
        budgetedIds.isEmpty() ? Map.of() : spentByCategory(userId, firstDay);

    List<CategoryBudgetItem> items = new ArrayList<>();
    BigDecimal totalBudgeted = BigDecimal.ZERO;
    BigDecimal totalSpent = BigDecimal.ZERO;

    for (Long categoryId : budgetedIds) {
      Category category = expenseCategories.get(categoryId);
      if (category == null) {
        continue;
      }
      CategoryBudget monthly = monthlyByCategory.get(categoryId);
      CategoryBudget def = defaultsByCategory.get(categoryId);
      CategoryBudget effective = monthly != null ? monthly : def;
      BudgetScope scope = monthly != null ? BudgetScope.MONTHLY : BudgetScope.DEFAULT;
      BigDecimal spent = scale(spentByCategory.getOrDefault(categoryId, BigDecimal.ZERO));

      CategoryBudgetItem item =
          toItem(
              category, effective, scope, def, spent, scope == BudgetScope.MONTHLY ? month : null);
      items.add(item);

      totalBudgeted = totalBudgeted.add(item.limitAmount());
      totalSpent = totalSpent.add(item.spentAmount());
    }

    items.sort(
        Comparator.comparingDouble(CategoryBudgetItem::usagePercent)
            .reversed()
            .thenComparing(CategoryBudgetItem::categoryName, String.CASE_INSENSITIVE_ORDER));

    totalBudgeted = scale(totalBudgeted);
    totalSpent = scale(totalSpent);
    BigDecimal totalRemaining = scale(totalBudgeted.subtract(totalSpent));
    double totalUsage = computeUsagePercent(totalSpent, totalBudgeted);
    BudgetStatus totalStatus = computeStatus(totalSpent, totalBudgeted);

    return new BudgetsSummary(
        month, totalBudgeted, totalSpent, totalRemaining, totalUsage, totalStatus, items);
  }

  @Transactional
  public CategoryBudgetItem upsert(
      long userId,
      long categoryId,
      BigDecimal limitAmount,
      YearMonth referenceMonth,
      YearMonth viewMonth) {
    Category category = requireExpenseCategory(userId, categoryId);
    if (limitAmount == null || limitAmount.signum() <= 0) {
      throw ApiException.validation("Informe um limite maior que zero.")
          .withFieldError("limitAmount", "Informe um limite maior que zero.");
    }

    BigDecimal scaledLimit = scale(limitAmount);
    Instant now = clock.instant();
    LocalDate refDate = referenceMonth != null ? referenceMonth.atDay(1) : null;

    Optional<CategoryBudget> existing =
        refDate == null
            ? budgets.findByUserIdAndCategoryIdAndReferenceMonthIsNull(userId, categoryId)
            : budgets.findByUserIdAndCategoryIdAndReferenceMonth(userId, categoryId, refDate);

    CategoryBudget saved;
    if (existing.isPresent()) {
      CategoryBudget entity = existing.get();
      entity.updateLimit(scaledLimit, now);
      saved = budgets.saveAndFlush(entity);
    } else {
      try {
        saved =
            budgets.saveAndFlush(new CategoryBudget(userId, categoryId, refDate, scaledLimit, now));
      } catch (DataIntegrityViolationException e) {
        // Outra gravação criou o mesmo orçamento entre a consulta e a inserção.
        throw ApiException.conflict(
            ErrorCode.CONFLICT,
            "Este orçamento foi salvo ao mesmo tempo em outro lugar. Tente novamente.");
      }
    }

    YearMonth targetMonth =
        viewMonth != null
            ? viewMonth
            : (referenceMonth != null ? referenceMonth : YearMonth.now(clock));

    CategoryBudget defaultBudget =
        refDate == null
            ? saved
            : budgets
                .findByUserIdAndCategoryIdAndReferenceMonthIsNull(userId, categoryId)
                .orElse(null);
    CategoryBudget monthlyBudget =
        refDate != null && targetMonth.equals(referenceMonth)
            ? saved
            : budgets
                .findByUserIdAndCategoryIdAndReferenceMonth(
                    userId, categoryId, targetMonth.atDay(1))
                .orElse(null);

    CategoryBudget effective = monthlyBudget != null ? monthlyBudget : defaultBudget;
    BudgetScope scope = monthlyBudget != null ? BudgetScope.MONTHLY : BudgetScope.DEFAULT;
    BigDecimal spent = scale(spentForCategory(userId, categoryId, targetMonth.atDay(1)));

    events.publishEvent(new FinancialDataChangedEvent(userId));
    return toItem(
        category,
        effective,
        scope,
        defaultBudget,
        spent,
        scope == BudgetScope.MONTHLY ? targetMonth : null);
  }

  @Transactional
  public void delete(long userId, long categoryId, YearMonth referenceMonth) {
    // Valida existência e propriedade da categoria (404 para categoria de outro usuário).
    categories
        .findByIdAndUserId(categoryId, userId)
        .orElseThrow(() -> ApiException.notFound("Categoria não encontrada."));

    Optional<CategoryBudget> existing =
        referenceMonth == null
            ? budgets.findByUserIdAndCategoryIdAndReferenceMonthIsNull(userId, categoryId)
            : budgets.findByUserIdAndCategoryIdAndReferenceMonth(
                userId, categoryId, referenceMonth.atDay(1));

    CategoryBudget target =
        existing.orElseThrow(() -> ApiException.notFound("Orçamento não encontrado."));
    budgets.delete(target);
    budgets.flush();
    events.publishEvent(new FinancialDataChangedEvent(userId));
  }

  private Category requireExpenseCategory(long userId, long categoryId) {
    Category category =
        categories
            .findByIdAndUserId(categoryId, userId)
            .orElseThrow(() -> ApiException.notFound("Categoria não encontrada."));
    if (category.getType() != CategoryType.EXPENSE) {
      throw ApiException.validation("Apenas categorias de despesa aceitam orçamento.")
          .withFieldError("categoryId", "Apenas categorias de despesa aceitam orçamento.");
    }
    return category;
  }

  private Map<Long, BigDecimal> spentByCategory(long userId, LocalDate month) {
    List<Object[]> unsplitRows =
        em.createQuery(
                "select t.categoryId, sum(t.amount)"
                    + " from Transaction t, Category c"
                    + " where c.id = t.categoryId and c.userId = t.userId"
                    + " and c.type = :expense and t.userId = :userId and t.referenceMonth = :month"
                    + " and not exists (select 1 from TransactionSplit s"
                    + " where s.transactionId = t.id and s.userId = t.userId)"
                    + " group by t.categoryId",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("month", month)
            .getResultList();
    List<Object[]> splitRows =
        em.createQuery(
                "select s.categoryId, sum(s.amount)"
                    + " from TransactionSplit s, Transaction t, Category c"
                    + " where s.transactionId = t.id and s.userId = t.userId"
                    + " and c.id = s.categoryId and c.userId = s.userId"
                    + " and c.type = :expense and t.userId = :userId and t.referenceMonth = :month"
                    + " group by s.categoryId",
                Object[].class)
            .setParameter("expense", CategoryType.EXPENSE)
            .setParameter("userId", userId)
            .setParameter("month", month)
            .getResultList();
    Map<Long, BigDecimal> result = new HashMap<>();
    for (Object[] row : unsplitRows) {
      result.merge((Long) row[0], (BigDecimal) row[1], BigDecimal::add);
    }
    for (Object[] row : splitRows) {
      result.merge((Long) row[0], (BigDecimal) row[1], BigDecimal::add);
    }
    return result;
  }

  private BigDecimal spentForCategory(long userId, long categoryId, LocalDate month) {
    BigDecimal unsplit =
        em.createQuery(
                "select coalesce(sum(t.amount), 0)"
                    + " from Transaction t"
                    + " where t.userId = :userId and t.categoryId = :categoryId"
                    + " and t.referenceMonth = :month"
                    + " and not exists (select 1 from TransactionSplit s"
                    + " where s.transactionId = t.id and s.userId = t.userId)",
                BigDecimal.class)
            .setParameter("userId", userId)
            .setParameter("categoryId", categoryId)
            .setParameter("month", month)
            .getSingleResult();
    BigDecimal split =
        em.createQuery(
                "select coalesce(sum(s.amount), 0)"
                    + " from TransactionSplit s, Transaction t"
                    + " where s.transactionId = t.id and s.userId = t.userId"
                    + " and s.userId = :userId and s.categoryId = :categoryId"
                    + " and t.referenceMonth = :month",
                BigDecimal.class)
            .setParameter("userId", userId)
            .setParameter("categoryId", categoryId)
            .setParameter("month", month)
            .getSingleResult();
    BigDecimal total = unsplit != null ? unsplit : BigDecimal.ZERO;
    return split != null ? total.add(split) : total;
  }

  static CategoryBudgetItem toItem(
      Category category,
      CategoryBudget effective,
      BudgetScope scope,
      CategoryBudget defaultBudget,
      BigDecimal spent,
      YearMonth referenceMonth) {
    BigDecimal limit = scale(effective.getLimitAmount());
    BigDecimal scaledSpent = scale(spent);
    BigDecimal remaining = scale(limit.subtract(scaledSpent));
    double usagePercent = computeUsagePercent(scaledSpent, limit);
    BudgetStatus status = computeStatus(scaledSpent, limit);
    boolean hasDefault = defaultBudget != null;
    BigDecimal defaultLimit = hasDefault ? scale(defaultBudget.getLimitAmount()) : null;
    return new CategoryBudgetItem(
        category.getId(),
        category.getName(),
        category.getColorHex(),
        limit,
        scaledSpent,
        remaining,
        usagePercent,
        status,
        scope,
        hasDefault,
        defaultLimit,
        referenceMonth);
  }

  public static BudgetStatus computeStatus(BigDecimal spent, BigDecimal limit) {
    if (limit == null || limit.signum() <= 0) {
      return BudgetStatus.OK;
    }
    if (spent.compareTo(limit) >= 0) {
      return BudgetStatus.EXCEEDED;
    }
    if (spent.multiply(HUNDRED).compareTo(limit.multiply(WARNING_THRESHOLD)) >= 0) {
      return BudgetStatus.WARNING;
    }
    return BudgetStatus.OK;
  }

  public static double computeUsagePercent(BigDecimal spent, BigDecimal limit) {
    if (limit == null || limit.signum() <= 0) {
      return 0.0;
    }
    double pct = spent.multiply(HUNDRED).divide(limit, 1, RoundingMode.HALF_UP).doubleValue();
    // Evita exibir 100.0% quando o gasto ainda é estritamente menor que o limite (ex: 999.99/1000).
    if (spent.compareTo(limit) < 0 && pct >= 100.0) {
      return 99.9;
    }
    return pct;
  }

  private static BigDecimal scale(BigDecimal value) {
    return value.setScale(2, RoundingMode.HALF_UP);
  }
}
