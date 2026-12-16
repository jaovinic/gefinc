package com.jvtech.gefinc.tag;

import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.CategoryType;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.Query;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Repository;

/**
 * Consulta agregada de resumo financeiro por tag no período, sempre restrita ao usuário (Princípio
 * III). Separa os totais por tag do total consolidado sem duplicação para lançamentos com múltiplas
 * tags.
 */
@Repository
class TagSummaryQuery {

  record Filter(
      YearMonth month,
      LocalDate dateFrom,
      LocalDate dateTo,
      List<Long> tagIds,
      HolderType holderType) {}

  record PerTagRow(
      Tag tag, BigDecimal incomeTotal, BigDecimal expenseTotal, long transactionCount) {}

  record Totals(BigDecimal incomeTotal, BigDecimal expenseTotal, long transactionCount) {}

  record RawSummary(List<PerTagRow> items, Totals totals) {}

  @PersistenceContext private EntityManager em;

  RawSummary aggregate(long userId, Filter filter) {
    StringBuilder commonWhere = new StringBuilder();
    List<Object[]> params = new ArrayList<>();
    appendPeriodAndHolderFilters(commonWhere, params, filter);

    // 1. Totais por tag
    StringBuilder perTagJpql =
        new StringBuilder(
            "select tg,"
                + " coalesce(sum(case when c.type = :income then tx.amount else 0 end), 0),"
                + " coalesce(sum(case when c.type = :expense then tx.amount else 0 end), 0),"
                + " count(tx.id)"
                + " from Transaction tx, Category c, TransactionGroupTag gt, Tag tg"
                + " where tx.userId = :userId"
                + " and c.id = tx.categoryId and c.userId = :userId"
                + " and gt.groupId = tx.groupId and gt.userId = :userId"
                + " and tg.id = gt.tagId and tg.userId = :userId");
    perTagJpql.append(commonWhere);
    if (filter.tagIds() != null && !filter.tagIds().isEmpty()) {
      perTagJpql.append(" and tg.id in :tagIds");
    }
    perTagJpql.append(" group by tg order by lower(tg.name), tg.id");

    Query perTagQuery = em.createQuery(perTagJpql.toString());
    bindCommon(perTagQuery, userId, filter, params);
    List<PerTagRow> items = new ArrayList<>();
    for (Object row : perTagQuery.getResultList()) {
      Object[] cols = (Object[]) row;
      items.add(
          new PerTagRow(
              (Tag) cols[0],
              toDecimal(cols[1]),
              toDecimal(cols[2]),
              ((Number) cols[3]).longValue()));
    }

    // 2. Total consolidado sem duplicação (cada ocorrência conta uma única vez via EXISTS)
    StringBuilder consolidatedJpql =
        new StringBuilder(
            "select"
                + " coalesce(sum(case when c.type = :income then tx.amount else 0 end), 0),"
                + " coalesce(sum(case when c.type = :expense then tx.amount else 0 end), 0),"
                + " count(tx.id)"
                + " from Transaction tx, Category c"
                + " where tx.userId = :userId"
                + " and c.id = tx.categoryId and c.userId = :userId"
                + " and exists (select 1 from TransactionGroupTag gt"
                + " where gt.groupId = tx.groupId and gt.userId = :userId");
    if (filter.tagIds() != null && !filter.tagIds().isEmpty()) {
      consolidatedJpql.append(" and gt.tagId in :tagIds");
    }
    consolidatedJpql.append(")");
    consolidatedJpql.append(commonWhere);

    Query consolidatedQuery = em.createQuery(consolidatedJpql.toString());
    bindCommon(consolidatedQuery, userId, filter, params);
    Object[] totalCols = (Object[]) consolidatedQuery.getSingleResult();
    Totals totals =
        new Totals(
            toDecimal(totalCols[0]), toDecimal(totalCols[1]), ((Number) totalCols[2]).longValue());

    return new RawSummary(items, totals);
  }

  private static void appendPeriodAndHolderFilters(
      StringBuilder where, List<Object[]> params, Filter filter) {
    if (filter.month() != null) {
      where.append(" and tx.referenceMonth = :month");
      params.add(new Object[] {"month", filter.month().atDay(1)});
    }
    if (filter.dateFrom() != null) {
      where.append(" and tx.dueDate >= :dateFrom");
      params.add(new Object[] {"dateFrom", filter.dateFrom()});
    }
    if (filter.dateTo() != null) {
      where.append(" and tx.dueDate <= :dateTo");
      params.add(new Object[] {"dateTo", filter.dateTo()});
    }
    if (filter.holderType() != null) {
      where.append(
          " and tx.accountId in (select a.id from Account a where a.userId = :userId"
              + " and (a.holderType = :holderType"
              + " or (a.type = :creditCard and a.bankAccountId in"
              + " (select b.id from Account b where b.userId = :userId"
              + " and b.holderType = :holderType))");
      if (filter.holderType() == HolderType.PF) {
        where.append(" or (a.type = :creditCard and a.bankAccountId is null)");
      }
      where.append("))");
      params.add(new Object[] {"holderType", filter.holderType()});
      params.add(new Object[] {"creditCard", AccountType.CREDIT_CARD});
    }
  }

  private static void bindCommon(Query query, long userId, Filter filter, List<Object[]> params) {
    query.setParameter("userId", userId);
    query.setParameter("income", CategoryType.INCOME);
    query.setParameter("expense", CategoryType.EXPENSE);
    if (filter.tagIds() != null && !filter.tagIds().isEmpty()) {
      query.setParameter("tagIds", filter.tagIds());
    }
    for (Object[] param : params) {
      query.setParameter((String) param[0], param[1]);
    }
  }

  private static BigDecimal toDecimal(Object value) {
    if (value == null) {
      return BigDecimal.ZERO;
    }
    if (value instanceof BigDecimal bd) {
      return bd;
    }
    return new BigDecimal(value.toString());
  }
}
