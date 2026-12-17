package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.tag.TagService;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

/** Filtros comuns à listagem e à exportação de lançamentos; todos opcionais e combinados com E. */
public record TransactionFilter(
    YearMonth month,
    Long accountId,
    Long categoryId,
    CategoryType kind,
    RecurrenceType recurrenceType,
    TransactionStatus status,
    HolderType holderType,
    LocalDate dateFrom,
    LocalDate dateTo,
    List<Long> tagIds,
    String q) {

  private static final int MAX_SEARCH_LENGTH = 120;

  /** Sem filtro algum. */
  public static TransactionFilter none() {
    return new TransactionFilter(null, null, null, null, null, null, null, null, null, null, null);
  }

  /** Recusa período invertido e busca longa demais e devolve o filtro com as tags normalizadas. */
  public TransactionFilter validated() {
    if (dateFrom != null && dateTo != null && dateFrom.isAfter(dateTo)) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "A data inicial não pode ser após a final.");
    }
    if (q != null && q.strip().length() > MAX_SEARCH_LENGTH) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "Busca muito longa.");
    }
    return new TransactionFilter(
        month,
        accountId,
        categoryId,
        kind,
        recurrenceType,
        status,
        holderType,
        dateFrom,
        dateTo,
        TagService.sanitizeFilterTagIds(tagIds),
        q);
  }

  /** Sem dados do usuário em logs: o texto buscado nunca é impresso (FR-003). */
  @Override
  public String toString() {
    return "TransactionFilter[REDACTED]";
  }
}
