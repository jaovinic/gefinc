package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.invoice.InvoiceBalanceGuard;
import com.jvtech.gefinc.tag.TagService;
import com.jvtech.gefinc.transaction.TransactionDtos.Patch;
import com.jvtech.gefinc.transaction.TransactionDtos.TransactionPage;
import com.jvtech.gefinc.transaction.TransactionDtos.TransactionResponse;
import java.time.Clock;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Consulta, edição, pagamento e estorno de ocorrências individuais. */
@Service
public class TransactionService {

  private static final int MAX_PAGE_SIZE = 200;
  private static final int MAX_SEARCH_LENGTH = 120;

  private final TransactionRepository transactions;
  private final TransactionGroupRepository groups;
  private final AccountRepository accounts;
  private final TransactionSearch search;
  private final TransactionMapper mapper;
  private final InvoiceBalanceGuard guard;
  private final CategoryRepository categories;
  private final CategorySwap categorySwap;
  private final IncomeSettlement incomeSettlement;
  private final TagService tagService;
  private final Clock clock;

  TransactionService(
      TransactionRepository transactions,
      TransactionGroupRepository groups,
      AccountRepository accounts,
      TransactionSearch search,
      TransactionMapper mapper,
      InvoiceBalanceGuard guard,
      CategoryRepository categories,
      CategorySwap categorySwap,
      IncomeSettlement incomeSettlement,
      TagService tagService,
      Clock clock) {
    this.transactions = transactions;
    this.groups = groups;
    this.accounts = accounts;
    this.search = search;
    this.mapper = mapper;
    this.guard = guard;
    this.categories = categories;
    this.categorySwap = categorySwap;
    this.incomeSettlement = incomeSettlement;
    this.tagService = tagService;
    this.clock = clock;
  }

  @Transactional
  public TransactionPage list(long userId, TransactionSearch.Filter filter, int page, int size) {
    if (page < 0 || size < 1 || size > MAX_PAGE_SIZE) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "Paginação inválida.");
    }
    if (filter.dateFrom() != null
        && filter.dateTo() != null
        && filter.dateFrom().isAfter(filter.dateTo())) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "A data inicial não pode ser após a final.");
    }
    if (filter.q() != null && filter.q().strip().length() > MAX_SEARCH_LENGTH) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "Busca muito longa.");
    }
    List<Long> cleanTagIds = TagService.sanitizeFilterTagIds(filter.tagIds());
    TransactionSearch.Filter normalizedFilter =
        new TransactionSearch.Filter(
            filter.month(),
            filter.accountId(),
            filter.categoryId(),
            filter.kind(),
            filter.recurrenceType(),
            filter.status(),
            filter.holderType(),
            filter.dateFrom(),
            filter.dateTo(),
            cleanTagIds,
            filter.q());
    incomeSettlement.settleDue(userId);
    TransactionSearch.Result result = search.search(userId, normalizedFilter, page, size);
    return new TransactionPage(
        mapper.toResponses(
            result.rows().stream().map(TransactionSearch.Row::transaction).toList(),
            groupByTransaction(result.rows())),
        page,
        size,
        result.total());
  }

  private static Function<Transaction, TransactionGroup> groupByTransaction(
      List<TransactionSearch.Row> rows) {
    Map<Long, TransactionGroup> byTransaction = new HashMap<>();
    rows.forEach(r -> byTransaction.put(r.transaction().getId(), r.group()));
    return t -> byTransaction.get(t.getId());
  }

  @Transactional
  public TransactionResponse get(long userId, long id) {
    incomeSettlement.settleDue(userId);
    Transaction tx = load(userId, id);
    return mapper.toResponse(tx, group(tx));
  }

  @Transactional
  public TransactionResponse patch(long userId, long id, Patch patch) {
    incomeSettlement.settleDue(userId);
    Transaction tx = load(userId, id);
    boolean hasFinancialChange = patch.amount() != null || patch.dueDate() != null;
    boolean hasDescription = patch.description() != null;
    boolean hasCategory = patch.categoryId() != null;
    boolean hasNotes = patch.notes() != null;
    boolean hasTags = patch.tagIds() != null;
    boolean card =
        (hasFinancialChange || hasCategory)
            && guard.lockIfCard(userId, tx.getAccountId()).isPresent();
    Account account = accounts.findByIdAndUserId(tx.getAccountId(), userId).orElseThrow();
    // Receita em conta de saldo entra e sai do caixa pela data: editável mesmo depois de recebida.
    boolean autoIncome = account.holdsBalance() && isIncome(tx);
    checkVersion(tx, patch.version());
    if (!hasFinancialChange && !hasDescription && !hasCategory && !hasNotes && !hasTags) {
      throw ApiException.validation(
          "Informe a descrição, o valor, o vencimento, a categoria, a observação ou as tags.");
    }
    if (hasFinancialChange && tx.isPaid() && !autoIncome) {
      throw new ApiException(
          ErrorCode.CONFLICT,
          "Ocorrências já pagas não podem ser editadas. Desfaça o pagamento antes.");
    }
    String newDescription = null;
    if (hasDescription) {
      newDescription = patch.description().strip();
      if (newDescription.isEmpty()) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("description", "Informe a descrição.");
      }
    }
    if (hasCategory) {
      categorySwap.require(userId, tx.getCategoryId(), patch.categoryId());
    }
    boolean categoryChanged = hasCategory && patch.categoryId() != tx.getCategoryId();
    // A trava do grupo (depois da conta) protege a sincronização da categoria dele.
    TransactionGroup group =
        categoryChanged ? groups.findForUpdate(tx.getGroupId(), userId).orElseThrow() : group(tx);
    boolean dueDateChanged = patch.dueDate() != null && !patch.dueDate().equals(tx.getDueDate());
    if (dueDateChanged) {
      if (card) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "dueDate", "O vencimento de lançamentos no cartão é definido pela fatura.");
      }
      tx.reschedule(patch.dueDate());
    }
    if (patch.amount() != null) {
      tx.setAmount(patch.amount());
    }
    // Só a mudança de data reavalia o status; editar o valor não mexe em status nem em paymentDate.
    if (autoIncome && dueDateChanged) {
      if (tx.getDueDate().isAfter(LocalDate.now(clock))) {
        tx.markPending();
      } else {
        tx.markPaid(tx.getDueDate());
      }
    }
    if (categoryChanged) {
      tx.setCategoryId(patch.categoryId());
    }
    if (hasFinancialChange || categoryChanged) {
      flush(tx, dueDateChanged);
      if (card && hasFinancialChange) {
        guard.assertNotOverpaid(userId, tx.getAccountId(), List.of(tx.getReferenceMonth()));
      }
    }
    // Fora do fixo, o grupo não fica preso a uma categoria que nenhuma ocorrência usa.
    boolean groupAbandoned =
        categoryChanged
            && group.getRecurrenceType() != RecurrenceType.FIXED
            && !transactions.existsByGroupIdAndUserIdAndCategoryId(
                group.getId(), userId, group.getCategoryId());
    if (groupAbandoned) {
      group.setCategoryId(patch.categoryId());
    }
    if (newDescription != null) {
      group.setDescription(newDescription);
    }
    if (hasNotes) {
      group.setNotes(TagService.normalizeNotes(patch.notes()));
    }
    if (groupAbandoned || newDescription != null || hasNotes) {
      groups.saveAndFlush(group);
    }
    if (hasTags) {
      tagService.syncGroupTags(userId, group.getId(), patch.tagIds());
    }
    return mapper.toResponse(tx, group);
  }

  private void flush(Transaction tx, boolean dueDateChanged) {
    try {
      transactions.saveAndFlush(tx);
      if (dueDateChanged) {
        transactions.checkMonthSlotNow();
      }
    } catch (DataIntegrityViolationException e) {
      // A categoria pode ter sido excluída entre a validação e a gravação.
      if (String.valueOf(e.getMostSpecificCause().getMessage()).contains("fk_tx_category")) {
        throw ApiException.notFound("Categoria não encontrada.");
      }
      throw new ApiException(
          ErrorCode.CONFLICT, "Já existe uma ocorrência deste lançamento no mês escolhido.");
    }
  }

  @Transactional
  public TransactionResponse pay(
      long userId, long id, LocalDate paymentDate, Long paidFromAccountId) {
    incomeSettlement.settleDue(userId);
    Transaction tx = load(userId, id);
    boolean card = guard.lockIfCard(userId, tx.getAccountId()).isPresent();
    if (tx.isPaid()) {
      throw new ApiException(ErrorCode.CONFLICT, "Este lançamento já está pago.");
    }
    Account account = accounts.findByIdAndUserId(tx.getAccountId(), userId).orElseThrow();
    if (account.isStoreCredit()) {
      if (paidFromAccountId == null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("paidFromAccountId", "Escolha de qual conta o pagamento saiu.");
      }
      Account payer =
          accounts
              .findForUpdate(paidFromAccountId, userId)
              .orElseThrow(() -> ApiException.notFound("Conta pagadora não encontrada."));
      if (!payer.holdsBalance()) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "paidFromAccountId", "O pagamento deve sair de uma conta bancária ou dinheiro.");
      }
      if (!payer.isActive()) {
        throw new ApiException(ErrorCode.ACCOUNT_INACTIVE, "A conta escolhida está inativa.")
            .withFieldError("paidFromAccountId", "A conta escolhida está inativa.");
      }
      tx.markPaid(paymentDate, paidFromAccountId);
    } else {
      if (paidFromAccountId != null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "paidFromAccountId", "A conta pagadora só se aplica a lançamentos de crediário.");
      }
      tx.markPaid(paymentDate);
    }
    transactions.saveAndFlush(tx);
    if (card) {
      guard.assertNotOverpaid(userId, tx.getAccountId(), List.of(tx.getReferenceMonth()));
    }
    return mapper.toResponse(tx, group(tx));
  }

  @Transactional
  public TransactionResponse unpay(long userId, long id) {
    incomeSettlement.settleDue(userId);
    Transaction tx = load(userId, id);
    if (!tx.isPaid()) {
      throw new ApiException(ErrorCode.CONFLICT, "Este lançamento não está pago.");
    }
    Account account = accounts.findByIdAndUserId(tx.getAccountId(), userId).orElseThrow();
    if (!tx.getDueDate().isAfter(LocalDate.now(clock)) && isIncome(tx) && account.holdsBalance()) {
      throw new ApiException(
          ErrorCode.CONFLICT,
          "Esta receita já entrou na conta na data informada. Para corrigir, edite ou exclua o lançamento.");
    }
    if (tx.getSettledByPaymentId() != null) {
      throw new ApiException(
          ErrorCode.CONFLICT,
          "Este item foi quitado por um pagamento de fatura. Desfaça o pagamento da fatura para reabri-lo.");
    }
    guard.lockIfCard(userId, tx.getAccountId());
    tx.markPending();
    transactions.saveAndFlush(tx);
    return mapper.toResponse(tx, group(tx));
  }

  private Transaction load(long userId, long id) {
    return transactions
        .findByIdAndUserId(id, userId)
        .orElseThrow(() -> ApiException.notFound("Lançamento não encontrado."));
  }

  private boolean isIncome(Transaction tx) {
    return categories
        .findByIdAndUserId(tx.getCategoryId(), tx.getUserId())
        .filter(c -> c.getType() == CategoryType.INCOME)
        .isPresent();
  }

  private TransactionGroup group(Transaction tx) {
    return groups.findByIdAndUserId(tx.getGroupId(), tx.getUserId()).orElseThrow();
  }

  private static void checkVersion(Transaction tx, long version) {
    if (tx.getVersion() != version) {
      throw new ApiException(
          ErrorCode.STALE_VERSION,
          "O lançamento foi alterado em outro lugar. Recarregue e tente novamente.");
    }
  }
}
