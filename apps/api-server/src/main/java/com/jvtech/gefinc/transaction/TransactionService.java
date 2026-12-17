package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.alert.FinancialDataChangedEvent;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.invoice.InvoiceBalanceGuard;
import com.jvtech.gefinc.tag.TagService;
import com.jvtech.gefinc.transaction.TransactionDtos.Patch;
import com.jvtech.gefinc.transaction.TransactionDtos.TransactionPage;
import com.jvtech.gefinc.transaction.TransactionDtos.TransactionResponse;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Consulta, edição, pagamento e estorno de ocorrências individuais. */
@Service
public class TransactionService {

  private static final int MAX_PAGE_SIZE = 200;

  @PersistenceContext private EntityManager em;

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
  private final TransactionSplitService splitService;
  private final Clock clock;
  private final ApplicationEventPublisher events;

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
      TransactionSplitService splitService,
      Clock clock) {
    this(
        transactions,
        groups,
        accounts,
        search,
        mapper,
        guard,
        categories,
        categorySwap,
        incomeSettlement,
        tagService,
        splitService,
        clock,
        event -> {});
  }

  @Autowired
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
      TransactionSplitService splitService,
      Clock clock,
      ApplicationEventPublisher events) {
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
    this.splitService = splitService;
    this.clock = clock;
    this.events = events;
  }

  @Transactional
  public TransactionPage list(long userId, TransactionFilter filter, int page, int size) {
    if (page < 0 || size < 1 || size > MAX_PAGE_SIZE) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "Paginação inválida.");
    }
    TransactionFilter normalized = filter.validated();
    incomeSettlement.settleDue(userId);
    TransactionSearch.Result result = search.search(userId, normalized, page, size);
    return new TransactionPage(toResponses(result.rows()), page, size, result.total());
  }

  /**
   * Todas as ocorrências do filtro, na mesma ordem da listagem. Acima de {@code maxRows} a
   * exportação é recusada: nunca se trunca em silêncio.
   */
  @Transactional
  public List<TransactionResponse> export(long userId, TransactionFilter filter, int maxRows) {
    TransactionFilter normalized = filter.validated();
    incomeSettlement.settleDue(userId);
    requireExportable(search.count(userId, normalized), maxRows);
    List<TransactionSearch.Row> rows = search.rows(userId, normalized, 0, maxRows + 1);
    // Outra requisição pode ter incluído linhas entre a contagem e a leitura.
    requireExportable(rows.size(), maxRows);
    return toResponses(rows);
  }

  private static void requireExportable(long total, int maxRows) {
    if (total > maxRows) {
      throw new ApiException(
          ErrorCode.BAD_REQUEST,
          "A exportação passa de " + maxRows + " lançamentos. Refine o período ou os filtros.");
    }
  }

  private List<TransactionResponse> toResponses(List<TransactionSearch.Row> rows) {
    return mapper.toResponses(
        rows.stream().map(TransactionSearch.Row::transaction).toList(), groupByTransaction(rows));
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
    boolean hasFinancialChange = patch.amount() != null || patch.dueDate() != null;
    boolean hasDescription = patch.description() != null;
    boolean hasCategory = patch.categoryId() != null;
    boolean hasNotes = patch.notes() != null;
    boolean hasTags = patch.tagIds() != null;
    boolean hasSplits = patch.splits() != null;
    boolean card =
        (hasFinancialChange || hasCategory || hasSplits) && lockAccountOfTransaction(userId, id);
    Transaction tx = load(userId, id);
    Account account = accounts.findByIdAndUserId(tx.getAccountId(), userId).orElseThrow();
    // Receita em conta de saldo entra e sai do caixa pela data: editável mesmo depois de recebida.
    boolean autoIncome = account.holdsBalance() && isIncome(tx);
    checkVersion(tx, patch.version());
    if (!hasFinancialChange
        && !hasDescription
        && !hasCategory
        && !hasNotes
        && !hasTags
        && !hasSplits) {
      throw ApiException.validation(
          "Informe a descrição, o valor, o vencimento, a categoria, a observação, as tags ou a divisão.");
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
    if (!hasSplits
        && patch.amount() != null
        && patch.amount().compareTo(tx.getAmount()) != 0
        && splitService.hasSplits(userId, tx.getId())) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "splits", "Atualize a divisão das categorias para corresponder ao novo valor.");
    }
    TransactionSplitService.ValidatedSplits validatedSplits = null;
    boolean clearingSplits = hasSplits && patch.splits().isEmpty();
    boolean settingSplits = hasSplits && !patch.splits().isEmpty();
    Long effectiveCategoryId = null;
    if (settingSplits) {
      CategoryType currentType =
          categories.findByIdAndUserId(tx.getCategoryId(), userId).orElseThrow().getType();
      BigDecimal targetAmount = patch.amount() != null ? patch.amount() : tx.getAmount();
      validatedSplits =
          splitService.validate(userId, account, patch.splits(), targetAmount, currentType);
      effectiveCategoryId = validatedSplits.primaryCategoryId();
    } else if (hasCategory) {
      categorySwap.require(userId, tx.getCategoryId(), patch.categoryId());
      effectiveCategoryId = patch.categoryId();
    }
    boolean categoryChanged =
        effectiveCategoryId != null && effectiveCategoryId != tx.getCategoryId();
    // A trava do grupo (depois da conta) protege a sincronização da categoria dele.
    TransactionGroup group =
        categoryChanged || settingSplits
            ? groups.findForUpdate(tx.getGroupId(), userId).orElseThrow()
            : group(tx);
    // Lido depois da trava do grupo, a mesma usada por quem grava a divisão.
    if (!hasSplits && categoryChanged && splitService.hasSplits(userId, id)) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "categoryId",
              "Este lançamento está dividido entre categorias; ajuste ou remova a divisão.");
    }
    if (settingSplits && group.getRecurrenceType() == RecurrenceType.FIXED) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("splits", "Lançamentos fixos não suportam divisão entre categorias.");
    }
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
      tx.setCategoryId(effectiveCategoryId);
    }
    if (hasSplits) {
      if (clearingSplits) {
        splitService.clearForTransaction(userId, tx.getId());
      } else {
        splitService.replaceForTransaction(userId, tx.getId(), validatedSplits.slices());
      }
    }
    if (hasFinancialChange || categoryChanged) {
      flush(tx, dueDateChanged);
      if (card && hasFinancialChange) {
        guard.assertNotOverpaid(userId, tx.getAccountId(), List.of(tx.getReferenceMonth()));
      }
    } else if (hasSplits && em != null) {
      em.createQuery(
              "update Transaction t set t.version = t.version + 1"
                  + " where t.id = :id and t.userId = :userId")
          .setParameter("id", tx.getId())
          .setParameter("userId", userId)
          .executeUpdate();
      em.refresh(tx);
    }
    // Fora do fixo, o grupo não fica preso a uma categoria que nenhuma ocorrência usa.
    boolean groupAbandoned =
        categoryChanged
            && group.getRecurrenceType() != RecurrenceType.FIXED
            && !transactions.existsByGroupIdAndUserIdAndCategoryId(
                group.getId(), userId, group.getCategoryId());
    if (groupAbandoned) {
      group.setCategoryId(effectiveCategoryId);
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
    events.publishEvent(new FinancialDataChangedEvent(userId));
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
    boolean card = lockAccountOfTransaction(userId, id);
    Transaction tx = load(userId, id);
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
    events.publishEvent(new FinancialDataChangedEvent(userId));
    return mapper.toResponse(tx, group(tx));
  }

  @Transactional
  public TransactionResponse unpay(long userId, long id) {
    incomeSettlement.settleDue(userId);
    lockAccountOfTransaction(userId, id);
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
    tx.markPending();
    transactions.saveAndFlush(tx);
    events.publishEvent(new FinancialDataChangedEvent(userId));
    return mapper.toResponse(tx, group(tx));
  }

  /**
   * Trava a conta do lançamento e diz se ela é cartão. Vem antes de {@link #load}: uma entidade já
   * carregada continuaria com o estado de antes da espera pela trava, mesmo se consultada de novo.
   */
  private boolean lockAccountOfTransaction(long userId, long id) {
    long accountId =
        transactions.findAccountId(id, userId).orElseThrow(TransactionService::notFound);
    return guard.lockIfCard(userId, accountId).isPresent();
  }

  private Transaction load(long userId, long id) {
    return transactions.findByIdAndUserId(id, userId).orElseThrow(TransactionService::notFound);
  }

  private static ApiException notFound() {
    return ApiException.notFound("Lançamento não encontrado.");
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
