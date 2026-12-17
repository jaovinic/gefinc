package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.alert.FinancialDataChangedEvent;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.transaction.TransactionDtos.SplitInput;
import com.jvtech.gefinc.transaction.TransactionDtos.SplitResponse;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;

/** Validação, persistência e leitura em lote das divisões por categoria de lançamentos. */
@Service
public class TransactionSplitService {

  static final int MIN_SPLITS = 2;
  static final int MAX_SPLITS = 20;

  private final TransactionSplitRepository splits;
  private final CategoryRepository categories;
  private final ApplicationEventPublisher events;

  public TransactionSplitService(TransactionSplitRepository splits, CategoryRepository categories) {
    this(splits, categories, event -> {});
  }

  @Autowired
  public TransactionSplitService(
      TransactionSplitRepository splits,
      CategoryRepository categories,
      ApplicationEventPublisher events) {
    this.splits = splits;
    this.categories = categories;
    this.events = events;
  }

  public record NormalizedSlice(long categoryId, BigDecimal amount, String note) {}

  public record ValidatedSplits(
      List<NormalizedSlice> slices, CategoryType type, long primaryCategoryId) {}

  public ValidatedSplits validate(
      long userId,
      Account account,
      List<SplitInput> inputs,
      BigDecimal expectedTotal,
      CategoryType requiredType) {
    if (inputs == null || inputs.size() < MIN_SPLITS) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("splits", "Informe pelo menos 2 categorias para dividir o lançamento.");
    }
    if (inputs.size() > MAX_SPLITS) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("splits", "No máximo 20 categorias na divisão.");
    }

    Set<Long> seenCategories = new HashSet<>(inputs.size());
    List<NormalizedSlice> normalized = new ArrayList<>(inputs.size());
    BigDecimal sum = BigDecimal.ZERO;
    CategoryType resolvedType = requiredType;

    for (SplitInput item : inputs) {
      if (item == null || item.categoryId() == null || item.amount() == null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("splits", "Cada fatia deve informar categoria e valor.");
      }
      if (item.amount().compareTo(new BigDecimal("0.01")) < 0) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("splits", "Cada fatia deve ter valor mínimo de R$ 0,01.");
      }
      if (!seenCategories.add(item.categoryId())) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("splits", "Não é possível repetir a mesma categoria na divisão.");
      }
      Category category =
          categories
              .findByIdAndUserId(item.categoryId(), userId)
              .orElseThrow(() -> ApiException.notFound("Categoria não encontrada."));
      if (resolvedType == null) {
        resolvedType = category.getType();
      } else if (category.getType() != resolvedType) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "splits",
                requiredType == null
                    ? "Todas as categorias da divisão devem ser do mesmo tipo (despesa ou receita)."
                    : "Não é possível misturar categorias de despesa e receita na divisão.");
      }
      sum = sum.add(item.amount());
      normalized.add(
          new NormalizedSlice(
              category.getId(),
              item.amount().setScale(2, java.math.RoundingMode.UNNECESSARY),
              normalizeNote(item.note())));
    }

    if (resolvedType == CategoryType.INCOME && !account.holdsBalance()) {
      String message =
          account.isCreditCard()
              ? "Receitas só podem entrar em conta bancária ou dinheiro, não em cartão de crédito."
              : "Receitas só podem entrar em conta bancária ou dinheiro, não em crediário.";
      throw ApiException.validation("Há campos inválidos.").withFieldError("accountId", message);
    }

    if (sum.compareTo(expectedTotal) != 0) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "splits", "A soma das fatias deve ser exatamente igual ao valor do lançamento.");
    }

    long primary =
        TransactionSplitCalculator.primaryCategoryId(
            normalized.stream()
                .map(s -> new TransactionSplitCalculator.SliceCategory(s.categoryId(), s.amount()))
                .toList());
    return new ValidatedSplits(normalized, resolvedType, primary);
  }

  public void replaceForTransaction(long userId, long transactionId, List<NormalizedSlice> slices) {
    splits.deleteByTransaction(userId, transactionId);
    splits.flush();
    saveSlices(userId, transactionId, slices);
    events.publishEvent(new FinancialDataChangedEvent(userId));
  }

  public void clearForTransaction(long userId, long transactionId) {
    splits.deleteByTransaction(userId, transactionId);
    splits.flush();
    events.publishEvent(new FinancialDataChangedEvent(userId));
  }

  public void createForInstallments(
      long userId, List<Transaction> installmentTxs, List<NormalizedSlice> totalSlices) {
    List<BigDecimal> weights = totalSlices.stream().map(NormalizedSlice::amount).toList();
    List<BigDecimal> installmentAmounts =
        installmentTxs.stream().map(Transaction::getAmount).toList();
    List<List<BigDecimal>> distributed;
    try {
      distributed =
          TransactionSplitCalculator.distributeAcrossInstallments(weights, installmentAmounts);
    } catch (IllegalArgumentException e) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("splits", e.getMessage());
    }

    List<TransactionSplit> batch = new ArrayList<>(installmentTxs.size() * totalSlices.size());
    for (int i = 0; i < installmentTxs.size(); i++) {
      Transaction tx = installmentTxs.get(i);
      List<BigDecimal> amounts = distributed.get(i);
      List<TransactionSplitCalculator.SliceCategory> sliceCats =
          new ArrayList<>(totalSlices.size());
      for (int j = 0; j < totalSlices.size(); j++) {
        NormalizedSlice template = totalSlices.get(j);
        BigDecimal sliceAmount = amounts.get(j);
        batch.add(
            new TransactionSplit(
                tx.getId(), userId, template.categoryId(), sliceAmount, template.note(), j));
        sliceCats.add(
            new TransactionSplitCalculator.SliceCategory(template.categoryId(), sliceAmount));
      }
      tx.setCategoryId(TransactionSplitCalculator.primaryCategoryId(sliceCats));
    }
    splits.saveAll(batch);
    splits.flush();
    events.publishEvent(new FinancialDataChangedEvent(userId));
  }

  /**
   * Reescalona proporcionalmente os splits existentes de uma ocorrência após redução de valor (ex.:
   * antecipação com desconto). Se o lançamento não tiver splits, não faz nada.
   */
  public void rescaleForTransaction(long userId, Transaction tx) {
    List<TransactionSplit> existing = splits.findByTransaction(userId, tx.getId());
    if (existing.isEmpty()) {
      return;
    }
    List<BigDecimal> weights = existing.stream().map(TransactionSplit::getAmount).toList();
    List<BigDecimal> rescaled;
    try {
      rescaled = TransactionSplitCalculator.allocateProportionally(weights, tx.getAmount());
    } catch (IllegalArgumentException e) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("discountAmount", e.getMessage());
    }
    List<TransactionSplitCalculator.SliceCategory> sliceCats = new ArrayList<>(existing.size());
    for (int i = 0; i < existing.size(); i++) {
      TransactionSplit entity = existing.get(i);
      BigDecimal nextAmount = rescaled.get(i);
      entity.setAmount(nextAmount);
      sliceCats.add(
          new TransactionSplitCalculator.SliceCategory(entity.getCategoryId(), nextAmount));
    }
    tx.setCategoryId(TransactionSplitCalculator.primaryCategoryId(sliceCats));
    splits.saveAll(existing);
    splits.flush();
    events.publishEvent(new FinancialDataChangedEvent(userId));
  }

  public boolean hasSplits(long userId, long transactionId) {
    return splits.countByTransaction(userId, transactionId) > 0;
  }

  public List<SplitResponse> splitsOfTransaction(long userId, long transactionId) {
    List<TransactionSplit> found = splits.findByTransaction(userId, transactionId);
    if (found.isEmpty()) {
      return null;
    }
    return found.stream().map(TransactionSplitService::toResponse).toList();
  }

  public Map<Long, List<SplitResponse>> splitsByTransactionIds(
      long userId, Collection<Long> transactionIds) {
    if (transactionIds == null || transactionIds.isEmpty()) {
      return Map.of();
    }
    List<TransactionSplit> found = splits.findByTransactions(userId, transactionIds);
    if (found.isEmpty()) {
      return Map.of();
    }
    Map<Long, List<SplitResponse>> result = new HashMap<>();
    for (TransactionSplit split : found) {
      result
          .computeIfAbsent(split.getTransactionId(), k -> new ArrayList<>())
          .add(toResponse(split));
    }
    return result;
  }

  private void saveSlices(long userId, long transactionId, List<NormalizedSlice> slices) {
    List<TransactionSplit> entities = new ArrayList<>(slices.size());
    for (int i = 0; i < slices.size(); i++) {
      NormalizedSlice slice = slices.get(i);
      entities.add(
          new TransactionSplit(
              transactionId, userId, slice.categoryId(), slice.amount(), slice.note(), i));
    }
    splits.saveAll(entities);
    splits.flush();
  }

  private static SplitResponse toResponse(TransactionSplit split) {
    return new SplitResponse(
        split.getId(), split.getCategoryId(), split.getAmount(), split.getNote());
  }

  private static String normalizeNote(String note) {
    if (note == null) {
      return null;
    }
    String trimmed = note.strip();
    return trimmed.isEmpty() ? null : trimmed;
  }
}
