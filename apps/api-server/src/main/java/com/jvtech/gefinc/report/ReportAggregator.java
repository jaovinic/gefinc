package com.jvtech.gefinc.report;

import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.dashboard.DashboardService;
import com.jvtech.gefinc.transaction.TransactionDtos.SplitResponse;
import com.jvtech.gefinc.transaction.TransactionStatus;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;

/**
 * Somas dos recortes que o Dashboard não cobre, sem banco. Lançamento dividido conta só pelas
 * fatias, receita só entra quando cai em conta com saldo (regra do Dashboard) e a parcela vale o
 * valor da ocorrência.
 */
final class ReportAggregator {

  private static final BigDecimal ZERO = new BigDecimal("0.00");

  /** Parte de uma ocorrência atribuída a uma categoria. */
  record Slice(long categoryId, CategoryType kind, BigDecimal amount, String note) {
    @Override
    public String toString() {
      return "Slice[REDACTED]";
    }
  }

  /** Uma ocorrência com as fatias que contam no recorte. */
  record Line(
      TransactionStatus status,
      LocalDate dueDate,
      LocalDate paymentDate,
      boolean settledByInvoice,
      boolean balanceAccount,
      List<Slice> slices) {
    @Override
    public String toString() {
      return "Line[REDACTED]";
    }
  }

  record CategoryTotal(
      CategoryType kind, long categoryId, BigDecimal amount, int count, BigDecimal percent) {
    @Override
    public String toString() {
      return "CategoryTotal[REDACTED]";
    }
  }

  record Totals(
      BigDecimal income,
      BigDecimal received,
      BigDecimal expense,
      BigDecimal paid,
      BigDecimal settledByInvoice,
      BigDecimal toDue,
      BigDecimal overdue) {
    @Override
    public String toString() {
      return "Totals[REDACTED]";
    }
  }

  record MonthPoint(YearMonth month, BigDecimal income, BigDecimal expense) {
    @Override
    public String toString() {
      return "MonthPoint[REDACTED]";
    }
  }

  private ReportAggregator() {}

  /** Fatias do rateio (ou a ocorrência inteira), só as da categoria filtrada quando há filtro. */
  static List<Slice> slices(
      long categoryId,
      BigDecimal amount,
      List<SplitResponse> splits,
      Long categoryFilter,
      Function<Long, CategoryType> kindOf) {
    List<Slice> all =
        splits == null || splits.isEmpty()
            ? List.of(new Slice(categoryId, kindOf.apply(categoryId), amount, null))
            : splits.stream()
                .map(
                    s ->
                        new Slice(
                            s.categoryId(), kindOf.apply(s.categoryId()), s.amount(), s.note()))
                .toList();
    return categoryFilter == null
        ? all
        : all.stream().filter(s -> s.categoryId() == categoryFilter).toList();
  }

  /** Total, quantidade e participação por categoria: receitas primeiro, do maior para o menor. */
  static List<CategoryTotal> byCategory(List<Line> lines) {
    Map<Long, BigDecimal> sums = new LinkedHashMap<>();
    Map<Long, Integer> counts = new LinkedHashMap<>();
    Map<Long, CategoryType> kinds = new LinkedHashMap<>();
    Map<CategoryType, BigDecimal> kindTotals = new LinkedHashMap<>();
    for (Line line : lines) {
      for (Slice slice : line.slices()) {
        if (!counts(line, slice)) {
          continue;
        }
        sums.merge(slice.categoryId(), slice.amount(), BigDecimal::add);
        counts.merge(slice.categoryId(), 1, Integer::sum);
        kinds.put(slice.categoryId(), slice.kind());
        kindTotals.merge(slice.kind(), slice.amount(), BigDecimal::add);
      }
    }
    List<CategoryTotal> result = new ArrayList<>(sums.size());
    sums.forEach(
        (categoryId, sum) -> {
          CategoryType kind = kinds.get(categoryId);
          Double percent = DashboardService.ratioPercent(sum, kindTotals.get(kind));
          result.add(
              new CategoryTotal(
                  kind,
                  categoryId,
                  sum.setScale(2),
                  counts.get(categoryId),
                  percent == null ? null : BigDecimal.valueOf(percent).setScale(1)));
        });
    result.sort(
        Comparator.comparing((CategoryTotal t) -> t.kind() != CategoryType.INCOME)
            .thenComparing(CategoryTotal::amount, Comparator.reverseOrder()));
    return result;
  }

  static Totals totals(List<Line> lines, LocalDate today) {
    BigDecimal income = ZERO;
    BigDecimal received = ZERO;
    BigDecimal expense = ZERO;
    BigDecimal paid = ZERO;
    BigDecimal settled = ZERO;
    BigDecimal toDue = ZERO;
    BigDecimal overdue = ZERO;
    for (Line line : lines) {
      boolean isPaid = line.status() == TransactionStatus.PAID;
      for (Slice slice : line.slices()) {
        if (!counts(line, slice)) {
          continue;
        }
        BigDecimal amount = slice.amount();
        if (slice.kind() == CategoryType.INCOME) {
          income = income.add(amount);
          if (isPaid && line.paymentDate() != null && !line.paymentDate().isAfter(today)) {
            received = received.add(amount);
          }
          continue;
        }
        expense = expense.add(amount);
        if (isPaid && line.settledByInvoice()) {
          settled = settled.add(amount);
        } else if (isPaid) {
          paid = paid.add(amount);
        } else if (line.dueDate().isBefore(today)) {
          overdue = overdue.add(amount);
        } else {
          toDue = toDue.add(amount);
        }
      }
    }
    return new Totals(income, received, expense, paid, settled, toDue, overdue);
  }

  /** Receitas e despesas pelo mês do vencimento, em ordem cronológica. */
  static List<MonthPoint> monthly(List<Line> lines) {
    Map<YearMonth, BigDecimal[]> months = new TreeMap<>();
    for (Line line : lines) {
      for (Slice slice : line.slices()) {
        if (!counts(line, slice)) {
          continue;
        }
        BigDecimal[] pair =
            months.computeIfAbsent(
                YearMonth.from(line.dueDate()), m -> new BigDecimal[] {ZERO, ZERO});
        int side = slice.kind() == CategoryType.INCOME ? 0 : 1;
        pair[side] = pair[side].add(slice.amount());
      }
    }
    return months.entrySet().stream()
        .map(e -> new MonthPoint(e.getKey(), e.getValue()[0], e.getValue()[1]))
        .toList();
  }

  private static boolean counts(Line line, Slice slice) {
    return slice.kind() != CategoryType.INCOME || line.balanceAccount();
  }
}
