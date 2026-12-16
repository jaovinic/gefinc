package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.Account;
import java.time.LocalDate;
import java.time.YearMonth;

/**
 * Calendário das ocorrências de um lançamento fixo, sempre a partir da data âncora. No cartão, a
 * âncora é a data de compra, cada ocorrência é uma compra e o vencimento vem da fatura (FR-021);
 * nas demais contas, a âncora é o primeiro vencimento.
 */
final class FixedSchedule {

  private FixedSchedule() {}

  /** Vencimento da ocorrência de índice {@code index} (0 = primeira). */
  static LocalDate dueDate(Account account, TransactionGroup group, int index) {
    if (account.isCreditCard()) {
      return DueDateCalculator.invoiceDueDate(
          step(group.getPurchaseDate(), group.getRecurrenceFrequency(), index),
          account.getClosingDay(),
          account.getDueDay());
    }
    return step(group.getFirstDueDate(), group.getRecurrenceFrequency(), index);
  }

  /**
   * A âncora mais {@code index} períodos. Nas repetições por mês, o dia da âncora é limitado ao
   * último dia de cada mês (31/01, 28/02, 31/03).
   */
  static LocalDate step(LocalDate anchor, RecurrenceFrequency frequency, int index) {
    return switch (frequency) {
      case WEEKLY -> anchor.plusWeeks(index);
      case BIWEEKLY -> anchor.plusDays(14L * index);
      case MONTHLY -> plusMonths(anchor, index);
      case QUARTERLY -> plusMonths(anchor, 3L * index);
      case SEMIANNUAL -> plusMonths(anchor, 6L * index);
      case ANNUAL -> plusMonths(anchor, 12L * index);
    };
  }

  private static LocalDate plusMonths(LocalDate anchor, long months) {
    YearMonth month = YearMonth.from(anchor).plusMonths(months);
    return month.atDay(Math.min(anchor.getDayOfMonth(), month.lengthOfMonth()));
  }
}
