package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.tag.TagDtos.TagResponse;
import com.jvtech.gefinc.tag.TagService;
import com.jvtech.gefinc.transaction.TransactionDtos.GroupDetailResponse;
import com.jvtech.gefinc.transaction.TransactionDtos.SplitResponse;
import com.jvtech.gefinc.transaction.TransactionDtos.TransactionResponse;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Converte entidades em respostas da API, calculando o indicador de atraso com o relógio injetado.
 * Só despesa fica atrasada: receita nunca é atrasada.
 */
@Component
public class TransactionMapper {

  private final Clock clock;
  private final CategoryRepository categories;
  private final TagService tagService;
  private final TransactionSplitService splitService;

  public TransactionMapper(
      Clock clock,
      CategoryRepository categories,
      TagService tagService,
      TransactionSplitService splitService) {
    this.clock = clock;
    this.categories = categories;
    this.tagService = tagService;
    this.splitService = splitService;
  }

  public TransactionResponse toResponse(Transaction tx, TransactionGroup group) {
    List<TagResponse> tags = tagService.tagsOfGroup(tx.getUserId(), group.getId());
    List<SplitResponse> splits = splitService.splitsOfTransaction(tx.getUserId(), tx.getId());
    return toResponse(tx, group, tags, splits, new IncomeLookup());
  }

  /** Converte várias ocorrências carregando categorias, tags e splits em lote (evita N+1). */
  public List<TransactionResponse> toResponses(
      List<Transaction> transactions, Function<Transaction, TransactionGroup> groupOf) {
    if (transactions.isEmpty()) {
      return List.of();
    }
    long userId = transactions.get(0).getUserId();
    Set<Long> groupIds =
        transactions.stream().map(Transaction::getGroupId).collect(Collectors.toSet());
    Set<Long> txIds = transactions.stream().map(Transaction::getId).collect(Collectors.toSet());
    Map<Long, List<TagResponse>> tagsByGroup = tagService.tagsByGroupIds(userId, groupIds);
    Map<Long, List<SplitResponse>> splitsByTx = splitService.splitsByTransactionIds(userId, txIds);
    IncomeLookup lookup = new IncomeLookup();
    return transactions.stream()
        .map(
            t ->
                toResponse(
                    t,
                    groupOf.apply(t),
                    tagsByGroup.getOrDefault(t.getGroupId(), List.of()),
                    splitsByTx.get(t.getId()),
                    lookup))
        .toList();
  }

  private TransactionResponse toResponse(
      Transaction tx,
      TransactionGroup group,
      List<TagResponse> tags,
      List<SplitResponse> splits,
      IncomeLookup lookup) {
    LocalDate today = LocalDate.now(clock);
    boolean overdue =
        tx.getStatus() == TransactionStatus.PENDING
            && tx.getDueDate().isBefore(today)
            && !lookup.isIncome(tx);
    return new TransactionResponse(
        tx.getId(),
        tx.getGroupId(),
        tx.getAccountId(),
        tx.getCategoryId(),
        group.getDescription(),
        group.getNotes(),
        tags,
        splits,
        group.getRecurrenceType(),
        frequencyOf(group),
        tx.getInstallmentNumber(),
        group.getTotalInstallments(),
        tx.getAmount(),
        tx.getDueDate(),
        tx.getPaymentDate(),
        tx.getPaidFromAccountId(),
        tx.getStatus(),
        tx.getSettledByPaymentId() != null,
        overdue,
        tx.getVersion());
  }

  /**
   * Categorias de receita do usuário, carregadas de uma vez e só quando alguma ocorrência está
   * pendente e vencida (caso raro): evita uma consulta por ocorrência.
   */
  private final class IncomeLookup {
    private final Map<Long, Set<Long>> incomeIdsByUser = new HashMap<>();

    boolean isIncome(Transaction tx) {
      return incomeIdsByUser
          .computeIfAbsent(
              tx.getUserId(),
              userId ->
                  categories.findAllOfUserByType(userId, CategoryType.INCOME).stream()
                      .map(Category::getId)
                      .collect(Collectors.toSet()))
          .contains(tx.getCategoryId());
    }
  }

  /** A repetição só existe no lançamento fixo; nos demais tipos o campo é omitido. */
  private static RecurrenceFrequency frequencyOf(TransactionGroup group) {
    return group.getRecurrenceType() == RecurrenceType.FIXED
        ? group.getRecurrenceFrequency()
        : null;
  }

  public GroupDetailResponse toDetail(
      TransactionGroup group,
      List<Transaction> transactions,
      int skippedSplits,
      List<Long> reassigned) {
    List<TagResponse> tags = tagService.tagsOfGroup(group.getUserId(), group.getId());
    Set<Long> txIds = transactions.stream().map(Transaction::getId).collect(Collectors.toSet());
    Map<Long, List<SplitResponse>> splitsByTx =
        splitService.splitsByTransactionIds(group.getUserId(), txIds);
    IncomeLookup lookup = new IncomeLookup();
    return new GroupDetailResponse(
        group.getId(),
        group.getDescription(),
        group.getNotes(),
        tags,
        group.getRecurrenceType(),
        frequencyOf(group),
        group.getTotalInstallments(),
        group.getTotalAmount(),
        group.getAccountId(),
        group.getCategoryId(),
        group.getPurchaseDate(),
        group.getEndMonth() == null ? null : YearMonth.from(group.getEndMonth()),
        group.getVersion(),
        transactions.stream()
            .map(t -> toResponse(t, group, tags, splitsByTx.get(t.getId()), lookup))
            .toList(),
        skippedSplits == 0 ? null : skippedSplits,
        reassigned);
  }
}
