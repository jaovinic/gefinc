package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.AccountType;
import com.jvtech.gefinc.account.HolderType;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.Query;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Repository;

/** Listagem filtrada e paginada de lançamentos, sempre restrita ao usuário (Princípio III). */
@Repository
class TransactionSearch {

  record Row(Transaction transaction, TransactionGroup group) {}

  record Result(List<Row> rows, long total) {}

  @PersistenceContext private EntityManager em;

  private record Criteria(String where, List<Object[]> params) {}

  Result search(long userId, TransactionFilter filter, int page, int size) {
    return new Result(rows(userId, filter, page, size), count(userId, filter));
  }

  /** Quantas ocorrências o filtro alcança, sem carregar nenhuma. */
  long count(long userId, TransactionFilter filter) {
    Criteria criteria = criteria(filter);
    Query count = em.createQuery("select count(t)" + criteria.where());
    bind(count, userId, criteria);
    return (Long) count.getSingleResult();
  }

  List<Row> rows(long userId, TransactionFilter filter, int page, int size) {
    Criteria criteria = criteria(filter);
    Query select =
        em.createQuery("select t, g" + criteria.where() + " order by t.dueDate desc, t.id desc")
            .setFirstResult(page * size)
            .setMaxResults(size);
    bind(select, userId, criteria);
    List<Row> rows = new ArrayList<>();
    for (Object result : select.getResultList()) {
      Object[] pair = (Object[]) result;
      rows.add(new Row((Transaction) pair[0], (TransactionGroup) pair[1]));
    }
    return rows;
  }

  private static void bind(Query query, long userId, Criteria criteria) {
    query.setParameter("userId", userId);
    for (Object[] param : criteria.params()) {
      query.setParameter((String) param[0], param[1]);
    }
  }

  private static Criteria criteria(TransactionFilter filter) {
    StringBuilder where =
        new StringBuilder(
            " from Transaction t, TransactionGroup g where g.id = t.groupId and g.userId = t.userId"
                + " and t.userId = :userId");
    List<Object[]> params = new ArrayList<>();
    if (filter.month() != null) {
      where.append(" and t.referenceMonth = :month");
      params.add(new Object[] {"month", filter.month().atDay(1)});
    }
    if (filter.accountId() != null) {
      where.append(" and t.accountId = :accountId");
      params.add(new Object[] {"accountId", filter.accountId()});
    }
    if (filter.categoryId() != null) {
      where.append(
          " and (t.categoryId = :categoryId"
              + " or exists (select 1 from TransactionSplit s"
              + " where s.transactionId = t.id and s.userId = :userId"
              + " and s.categoryId = :categoryId))");
      params.add(new Object[] {"categoryId", filter.categoryId()});
    }
    if (filter.kind() != null) {
      where.append(
          " and t.categoryId in (select c.id from Category c where c.userId = :userId"
              + " and c.type = :kind)");
      params.add(new Object[] {"kind", filter.kind()});
    }
    if (filter.recurrenceType() != null) {
      where.append(" and g.recurrenceType = :recurrence");
      params.add(new Object[] {"recurrence", filter.recurrenceType()});
    }
    if (filter.status() != null) {
      where.append(" and t.status = :status");
      params.add(new Object[] {"status", filter.status()});
    }
    if (filter.holderType() != null) {
      where.append(
          " and t.accountId in (select a.id from Account a where a.userId = :userId"
              + " and (a.holderType = :holderType"
              + " or (a.type = :creditCard and a.bankAccountId in"
              + " (select b.id from Account b where b.userId = :userId"
              + " and b.holderType = :holderType))");
      // Cartão sem conta vinculada é pessoa física (mesma regra do AccountHolderResolver).
      if (filter.holderType() == HolderType.PF) {
        where.append(" or (a.type = :creditCard and a.bankAccountId is null)");
      }
      where.append("))");
      params.add(new Object[] {"holderType", filter.holderType()});
      params.add(new Object[] {"creditCard", AccountType.CREDIT_CARD});
    }

    if (filter.dateFrom() != null) {
      where.append(" and t.dueDate >= :dateFrom");
      params.add(new Object[] {"dateFrom", filter.dateFrom()});
    }
    if (filter.dateTo() != null) {
      where.append(" and t.dueDate <= :dateTo");
      params.add(new Object[] {"dateTo", filter.dateTo()});
    }
    if (filter.tagIds() != null && !filter.tagIds().isEmpty()) {
      where.append(
          " and exists (select 1 from TransactionGroupTag gt"
              + " where gt.groupId = g.id and gt.userId = :userId and gt.tagId in :tagIds)");
      params.add(new Object[] {"tagIds", filter.tagIds()});
    }
    if (filter.q() != null) {
      String term = filter.q().strip();
      if (!term.isEmpty()) {
        where.append(
            " and (lower(g.description) like :q escape '\\'"
                + " or lower(coalesce(g.notes, '')) like :q escape '\\')");
        params.add(new Object[] {"q", "%" + escapeLike(term.toLowerCase(Locale.ROOT)) + "%"});
      }
    }

    return new Criteria(where.toString(), params);
  }

  private static String escapeLike(String value) {
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
  }
}
