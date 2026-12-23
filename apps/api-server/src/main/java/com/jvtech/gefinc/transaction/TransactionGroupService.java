package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.alert.FinancialDataChangedEvent;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.invoice.InvoiceBalanceGuard;
import com.jvtech.gefinc.tag.TagService;
import com.jvtech.gefinc.transaction.TransactionDtos.AmountChange;
import com.jvtech.gefinc.transaction.TransactionDtos.AnticipateRequest;
import com.jvtech.gefinc.transaction.TransactionDtos.GroupImpact;
import com.jvtech.gefinc.transaction.TransactionDtos.GroupInput;
import com.jvtech.gefinc.transaction.TransactionDtos.GroupUpdate;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Predicate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/** Cria e mantém os grupos de lançamento (avulso, fixo e parcelado) e suas ocorrências. */
@Service
public class TransactionGroupService {

  /** Janela de ocorrências de um lançamento fixo: mês corrente mais 11 (12 meses). */
  static final int FIXED_WINDOW_MONTHS = 12;

  /** Trava de segurança: ocorrências geradas por chamada em um grupo. */
  static final int MAX_FIXED_PER_CALL = 1200;

  private static final Logger log = LoggerFactory.getLogger(TransactionGroupService.class);

  private final TransactionTemplate transaction;
  private final TransactionGroupRepository groups;
  private final TransactionRepository transactions;
  private final AccountRepository accounts;
  private final CategoryRepository categories;
  private final CategorySwap categorySwap;
  private final Clock clock;
  private final InvoiceBalanceGuard guard;
  private final IncomeSettlement incomeSettlement;
  private final TagService tagService;
  private final TransactionSplitService splitService;
  private final ApplicationEventPublisher events;

  public TransactionGroupService(
      TransactionGroupRepository groups,
      TransactionRepository transactions,
      AccountRepository accounts,
      CategoryRepository categories,
      CategorySwap categorySwap,
      Clock clock,
      InvoiceBalanceGuard guard,
      IncomeSettlement incomeSettlement,
      TagService tagService,
      TransactionSplitService splitService,
      PlatformTransactionManager transactionManager) {
    this(
        groups,
        transactions,
        accounts,
        categories,
        categorySwap,
        clock,
        guard,
        incomeSettlement,
        tagService,
        splitService,
        transactionManager,
        event -> {});
  }

  @Autowired
  public TransactionGroupService(
      TransactionGroupRepository groups,
      TransactionRepository transactions,
      AccountRepository accounts,
      CategoryRepository categories,
      CategorySwap categorySwap,
      Clock clock,
      InvoiceBalanceGuard guard,
      IncomeSettlement incomeSettlement,
      TagService tagService,
      TransactionSplitService splitService,
      PlatformTransactionManager transactionManager,
      ApplicationEventPublisher events) {
    this.transaction = new TransactionTemplate(transactionManager);
    this.groups = groups;
    this.transactions = transactions;
    this.accounts = accounts;
    this.categories = categories;
    this.categorySwap = categorySwap;
    this.clock = clock;
    this.guard = guard;
    this.incomeSettlement = incomeSettlement;
    this.tagService = tagService;
    this.splitService = splitService;
    this.events = events;
  }

  /**
   * Grupo com as suas ocorrências. {@code skippedSplits} conta os lançamentos divididos que uma
   * troca de categoria em lote deixou de fora. {@code reassigned} traz as ocorrências cuja
   * categoria (e {@code version}) a edição do grupo mudou; {@code null} nas demais operações.
   */
  public record GroupView(
      TransactionGroup group,
      List<Transaction> transactions,
      int skippedSplits,
      List<Long> reassigned) {
    public GroupView(TransactionGroup group, List<Transaction> transactions) {
      this(group, transactions, 0, null);
    }
  }

  @Transactional
  public GroupView create(long userId, GroupInput input) {
    Account account = activeAccount(userId, input.accountId());
    boolean hasSplits = input.splits() != null;
    TransactionSplitService.ValidatedSplits validatedSplits = null;
    CategoryType categoryType;
    long effectiveCategoryId;
    if (hasSplits) {
      if (input.recurrenceType() == RecurrenceType.FIXED) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("splits", "Lançamentos fixos não suportam divisão entre categorias.");
      }
      validatedSplits =
          splitService.validate(userId, account, input.splits(), input.totalAmount(), null);
      categoryType = validatedSplits.type();
      effectiveCategoryId = validatedSplits.primaryCategoryId();
    } else {
      Category category =
          categories
              .findByIdAndUserId(input.categoryId(), userId)
              .orElseThrow(() -> ApiException.notFound("Categoria não encontrada."));
      if (category.getType() == CategoryType.INCOME && !account.holdsBalance()) {
        String message =
            account.isCreditCard()
                ? "Receitas só podem entrar em conta bancária ou dinheiro, não em cartão de crédito."
                : "Receitas só podem entrar em conta bancária ou dinheiro, não em crediário.";
        throw ApiException.validation("Há campos inválidos.").withFieldError("accountId", message);
      }
      categoryType = category.getType();
      effectiveCategoryId = category.getId();
    }
    int installments = input.totalInstallments() == null ? 1 : input.totalInstallments();
    if (input.recurrenceType() != RecurrenceType.INSTALLMENT && installments != 1) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "totalInstallments", "Somente lançamentos parcelados têm mais de uma parcela.");
    }
    if (input.recurrenceType() != RecurrenceType.FIXED
        && frequencyOf(input) != RecurrenceFrequency.MONTHLY) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "recurrenceFrequency",
              "Somente lançamentos fixos têm repetição diferente de mensal.");
    }
    boolean payNow = Boolean.TRUE.equals(input.payNow());
    if (payNow) {
      assertCanPayNow(account, categoryType, input, installments);
    }
    GroupInput normalized =
        effectiveCategoryId == input.categoryId()
            ? input
            : new GroupInput(
                input.description(),
                input.recurrenceType(),
                input.totalAmount(),
                input.totalInstallments(),
                input.accountId(),
                effectiveCategoryId,
                input.purchaseDate(),
                input.firstDueDate(),
                input.payNow(),
                input.recurrenceFrequency(),
                input.notes(),
                input.tagIds(),
                input.splits());
    GroupView created =
        switch (normalized.recurrenceType()) {
          case VARIABLE -> createVariable(userId, account, normalized, validatedSplits);
          case FIXED -> createFixed(userId, account, normalized);
          case INSTALLMENT ->
              createInstallments(userId, account, normalized, installments, validatedSplits);
        };
    if (payNow) {
      // Mesma operação de TransactionService.pay, na mesma transação da criação.
      Transaction tx = created.transactions().get(0);
      tx.markPaid(tx.getDueDate());
      transactions.saveAndFlush(tx);
    }
    // Receita com vencimento até hoje já entra na conta; a liquidação limpa o contexto de
    // persistência, então o grupo é lido de novo.
    incomeSettlement.settleDue(userId);
    events.publishEvent(new FinancialDataChangedEvent(userId));
    return view(userId, created.group().getId());
  }

  /**
   * "Pagar agora" só vale para despesa avulsa (ou parcelada em 1x) em conta bancária ou dinheiro,
   * com vencimento até hoje; cartão passa pela fatura e crediário exige escolher a conta pagadora.
   */
  private void assertCanPayNow(
      Account account, CategoryType categoryType, GroupInput input, int installments) {
    String message;
    if (account.isCreditCard()) {
      message = "Compras no cartão são pagas pela fatura.";
    } else if (!account.holdsBalance()) {
      message = "Lançamentos de crediário devem ser baixados escolhendo a conta pagadora.";
    } else if (categoryType != CategoryType.EXPENSE) {
      message = "Somente despesas podem ser pagas na criação.";
    } else if (input.recurrenceType() == RecurrenceType.FIXED
        || (input.recurrenceType() == RecurrenceType.INSTALLMENT && installments > 1)) {
      message = "Somente lançamentos avulsos podem ser pagos na criação.";
    } else if (input.firstDueDate() == null || input.firstDueDate().isAfter(LocalDate.now(clock))) {
      message = "Só é possível pagar na criação lançamentos com vencimento até hoje.";
    } else {
      return;
    }
    throw ApiException.validation("Há campos inválidos.").withFieldError("payNow", message);
  }

  private GroupView createVariable(
      long userId,
      Account account,
      GroupInput input,
      TransactionSplitService.ValidatedSplits validatedSplits) {
    LocalDate due = firstDueDate(account, input);
    TransactionGroup group = saveGroup(userId, input, 1, due);
    Transaction tx =
        transactions.saveAndFlush(
            new Transaction(
                group.getId(),
                userId,
                account.getId(),
                input.categoryId(),
                1,
                input.totalAmount(),
                due));
    if (validatedSplits != null) {
      splitService.replaceForTransaction(userId, tx.getId(), validatedSplits.slices());
    }
    return new GroupView(group, List.of(tx));
  }

  private static RecurrenceFrequency frequencyOf(GroupInput input) {
    return input.recurrenceFrequency() == null
        ? RecurrenceFrequency.MONTHLY
        : input.recurrenceFrequency();
  }

  private GroupView createFixed(long userId, Account account, GroupInput input) {
    LocalDate due = firstDueDate(account, input);
    TransactionGroup group = saveGroup(userId, input, 1, due);
    List<LocalDate> dates = fixedDueDates(group, account, 0);
    if (dates.size() > MAX_FIXED_PER_CALL) {
      // A transação é desfeita: nada é gravado nem truncado.
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              account.isCreditCard() ? "purchaseDate" : "firstDueDate",
              "A data é antiga demais para esta repetição (mais de "
                  + MAX_FIXED_PER_CALL
                  + " ocorrências).");
    }
    return new GroupView(group, saveFixed(group, 0, dates));
  }

  private GroupView createInstallments(
      long userId,
      Account account,
      GroupInput input,
      int installments,
      TransactionSplitService.ValidatedSplits validatedSplits) {
    if (input.totalInstallments() == null) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("totalInstallments", "Informe a quantidade de parcelas.");
    }
    if (installments == 1) {
      // Uma parcela é tratada como compra avulsa, sem erro.
      GroupInput single =
          new GroupInput(
              input.description(),
              RecurrenceType.VARIABLE,
              input.totalAmount(),
              1,
              input.accountId(),
              input.categoryId(),
              input.purchaseDate(),
              input.firstDueDate(),
              input.payNow(),
              input.recurrenceFrequency(),
              input.notes(),
              input.tagIds(),
              input.splits());
      return createVariable(userId, account, single, validatedSplits);
    }
    if (input.totalAmount().movePointRight(2).longValueExact() < installments) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "totalAmount",
              "O valor deve ter pelo menos R$ 0,01 por parcela (" + installments + " parcelas).");
    }
    if (!account.isCreditCard() && input.firstDueDate() == null) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("firstDueDate", "Informe o vencimento da primeira parcela.");
    }
    List<InstallmentScheduler.Installment> schedule =
        InstallmentScheduler.schedule(
            account.isCreditCard() ? account.getClosingDay() : null,
            account.isCreditCard() ? account.getDueDay() : null,
            input.purchaseDate(),
            input.firstDueDate(),
            input.totalAmount(),
            installments);
    TransactionGroup group = saveGroup(userId, input, installments, schedule.get(0).dueDate());
    List<Transaction> created = new ArrayList<>();
    for (InstallmentScheduler.Installment installment : schedule) {
      created.add(
          transactions.save(
              new Transaction(
                  group.getId(),
                  userId,
                  account.getId(),
                  input.categoryId(),
                  installment.number(),
                  installment.amount(),
                  installment.dueDate())));
    }
    transactions.flush();
    if (validatedSplits != null) {
      splitService.createForInstallments(userId, created, validatedSplits.slices());
      transactions.saveAll(created);
      transactions.flush();
    }
    return new GroupView(group, created);
  }

  /**
   * Vencimento da primeira ocorrência: calculado pela fatura no cartão; informado nas demais
   * contas.
   */
  private LocalDate firstDueDate(Account account, GroupInput input) {
    if (account.isCreditCard()) {
      return DueDateCalculator.invoiceDueDate(
          input.purchaseDate(), account.getClosingDay(), account.getDueDay());
    }
    if (input.firstDueDate() == null) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("firstDueDate", "Informe o vencimento.");
    }
    return input.firstDueDate();
  }

  private TransactionGroup saveGroup(
      long userId, GroupInput input, int installments, LocalDate firstDueDate) {
    TransactionGroup group =
        new TransactionGroup(
            userId,
            input.description().strip(),
            input.recurrenceType(),
            installments,
            input.totalAmount(),
            input.accountId(),
            input.categoryId(),
            input.purchaseDate(),
            firstDueDate,
            frequencyOf(input),
            clock.instant());
    group.setNotes(TagService.normalizeNotes(input.notes()));
    TransactionGroup saved = groups.saveAndFlush(group);
    tagService.syncGroupTags(userId, saved.getId(), input.tagIds());
    return saved;
  }

  /**
   * Vencimentos das ocorrências a gerar a partir do índice informado: até o horizonte (mês corrente
   * mais 11), com ao menos uma em mês futuro, ou até o mês de encerramento. A primeira ocorrência é
   * sempre gerada. Devolve no máximo uma além do limite por chamada, para quem chama detectar o
   * excesso.
   */
  private List<LocalDate> fixedDueDates(TransactionGroup group, Account account, int fromIndex) {
    YearMonth current = YearMonth.now(clock);
    YearMonth horizon = current.plusMonths(FIXED_WINDOW_MONTHS - 1);
    YearMonth end = group.getEndMonth() == null ? null : YearMonth.from(group.getEndMonth());
    List<LocalDate> dates = new ArrayList<>();
    for (int index = fromIndex; dates.size() <= MAX_FIXED_PER_CALL; index++) {
      LocalDate due = FixedSchedule.dueDate(account, group, index);
      YearMonth month = YearMonth.from(due);
      if (index > 0
          && month.isAfter(horizon)
          && YearMonth.from(FixedSchedule.dueDate(account, group, index - 1)).isAfter(current)) {
        break;
      }
      if (end != null && month.isAfter(end)) {
        break;
      }
      dates.add(due);
    }
    return dates;
  }

  private List<Transaction> saveFixed(
      TransactionGroup group, int fromIndex, List<LocalDate> dates) {
    List<Transaction> created = new ArrayList<>(dates.size());
    for (int i = 0; i < dates.size(); i++) {
      Transaction tx =
          new Transaction(
              group.getId(),
              group.getUserId(),
              group.getAccountId(),
              group.getCategoryId(),
              fromIndex + i + 1,
              group.getTotalAmount(),
              dates.get(i));
      if (group.getRecurrenceFrequency().repeatsMonth()) {
        tx.releaseMonthSlot();
      }
      created.add(transactions.save(tx));
    }
    transactions.flush();
    return created;
  }

  @Transactional
  public GroupView get(long userId, long groupId) {
    incomeSettlement.settleDue(userId);
    return view(userId, groupId);
  }

  private GroupView view(long userId, long groupId) {
    TransactionGroup group = load(userId, groupId);
    return new GroupView(
        group, transactions.findByGroupIdAndUserIdOrderByInstallmentNumber(groupId, userId));
  }

  @Transactional
  public GroupView update(long userId, long groupId, GroupUpdate input) {
    incomeSettlement.settleDue(userId);
    TransactionGroup group = lock(userId, groupId).group();
    if (group.getVersion() != input.version()) {
      throw new ApiException(
          ErrorCode.STALE_VERSION,
          "O lançamento foi alterado em outro lugar. Recarregue e tente de novo.");
    }
    Category target = categorySwap.require(userId, group.getCategoryId(), input.categoryId());
    // Lidos antes da troca em lote, que limpa o contexto de persistência.
    List<Transaction> pending =
        transactions.findByGroupIdAndUserIdOrderByInstallmentNumber(groupId, userId).stream()
            .filter(tx -> !tx.isPaid())
            .toList();
    Set<Long> divided = dividedIds(userId, pending);
    int skipped = skippedSplits(pending, divided, target.getId());
    // As mesmas linhas que a troca em lote alcança (ver reassignPendingOfGroup).
    List<Long> reassigned =
        pending.stream()
            .filter(tx -> !divided.contains(tx.getId()) && tx.getCategoryId() != target.getId())
            .map(Transaction::getId)
            .toList();
    // Se nenhuma pendente vai mudar, o grupo não assume uma categoria que elas não têm.
    boolean keepsGroupCategory =
        group.getRecurrenceType() != RecurrenceType.FIXED
            && skipped > 0
            && divided.size() == pending.size();
    group.setDescription(input.description().strip());
    if (!keepsGroupCategory) {
      group.setCategoryId(target.getId());
    }
    if (input.notes() != null) {
      group.setNotes(TagService.normalizeNotes(input.notes()));
    }
    groups.saveAndFlush(group);
    if (input.tagIds() != null) {
      tagService.syncGroupTags(userId, groupId, input.tagIds());
    }
    transactions.reassignPendingOfGroup(groupId, userId, target.getId());
    events.publishEvent(new FinancialDataChangedEvent(userId));
    GroupView view = get(userId, groupId);
    return new GroupView(view.group(), view.transactions(), skipped, reassigned);
  }

  private Set<Long> dividedIds(long userId, List<Transaction> candidates) {
    return splitService
        .splitsByTransactionIds(userId, candidates.stream().map(Transaction::getId).toList())
        .keySet();
  }

  /** Divididos que mantêm uma categoria diferente da pedida. */
  private static int skippedSplits(
      List<Transaction> candidates, Set<Long> divided, long categoryId) {
    return (int)
        candidates.stream()
            .filter(tx -> divided.contains(tx.getId()) && tx.getCategoryId() != categoryId)
            .count();
  }

  private static GroupView withSkipped(GroupView view, int skipped) {
    return new GroupView(view.group(), view.transactions(), skipped, view.reassigned());
  }

  /**
   * Altera o valor (só no fixo) e a categoria (fixo ou parcelado) das ocorrências pendentes a
   * partir de um mês ou, quando informada, de uma ocorrência. No fixo, a categoria passa também ao
   * grupo, que é o modelo das próximas gerações.
   */
  @Transactional
  public GroupView changeAmount(long userId, long groupId, AmountChange change) {
    incomeSettlement.settleDue(userId);
    Locked locked = lock(userId, groupId);
    TransactionGroup group = locked.group();
    BigDecimal amount = change.amount();
    if (amount == null && change.categoryId() == null) {
      throw ApiException.validation("Informe o valor ou a categoria.");
    }
    if (amount != null) {
      requireFixed(group, "Somente lançamentos fixos têm valor mensal alterável.");
    }
    if (group.getRecurrenceType() == RecurrenceType.VARIABLE) {
      throw ApiException.validation("Lançamentos avulsos são alterados um a um.");
    }
    Long categoryId =
        change.categoryId() == null
            ? null
            : categorySwap.require(userId, group.getCategoryId(), change.categoryId()).getId();
    List<Transaction> all =
        transactions.findByGroupIdAndUserIdOrderByInstallmentNumber(groupId, userId);
    if (all.isEmpty()) {
      throw ApiException.validation("Este lançamento não tem ocorrências para alterar.");
    }
    List<Transaction> changed =
        all.stream().filter(changedBy(change, all).and(tx -> !tx.isPaid())).toList();
    if (amount != null) {
      changed.forEach(tx -> tx.setAmount(amount));
      group.setTotalAmount(amount);
    }
    int skipped = 0;
    if (categoryId != null) {
      Set<Long> divided = dividedIds(userId, changed);
      skipped = skippedSplits(changed, divided, categoryId);
      changed.stream()
          .filter(tx -> !divided.contains(tx.getId()))
          .forEach(tx -> tx.setCategoryId(categoryId));
      if (group.getRecurrenceType() == RecurrenceType.FIXED
          || (all.stream().noneMatch(tx -> tx.getCategoryId() == group.getCategoryId())
              && all.stream().anyMatch(tx -> tx.getCategoryId() == categoryId))) {
        group.setCategoryId(categoryId);
      }
    }
    groups.saveAndFlush(group);
    transactions.flush();
    if (amount != null && locked.card()) {
      guard.assertNotOverpaid(
          userId,
          group.getAccountId(),
          changed.stream().map(Transaction::getReferenceMonth).distinct().toList());
    }
    events.publishEvent(new FinancialDataChangedEvent(userId));
    return withSkipped(get(userId, groupId), skipped);
  }

  /**
   * Ocorrências alcançadas pelo reajuste; o número da ocorrência, se informado, prevalece sobre o
   * mês. Recusa o que está fora do que já foi gerado.
   */
  private static Predicate<Transaction> changedBy(AmountChange change, List<Transaction> all) {
    Integer fromNumber = change.fromInstallmentNumber();
    if (fromNumber != null) {
      int lastNumber = all.get(all.size() - 1).getInstallmentNumber();
      if (fromNumber > lastNumber) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "fromInstallmentNumber",
                "A ocorrência deve estar entre as já geradas (até " + lastNumber + ").");
      }
      return tx -> tx.getInstallmentNumber() >= fromNumber;
    }
    YearMonth last = YearMonth.from(all.get(all.size() - 1).getReferenceMonth());
    if (change.fromMonth().isAfter(last)) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "fromMonth",
              "O mês deve estar dentro das ocorrências já geradas (até " + last + ").");
    }
    LocalDate from = change.fromMonth().atDay(1);
    return tx -> !tx.getReferenceMonth().isBefore(from);
  }

  /** Encerra um lançamento fixo: remove as ocorrências pendentes depois do mês informado. */
  @Transactional
  public GroupView end(long userId, long groupId, YearMonth endMonth) {
    incomeSettlement.settleDue(userId);
    Locked locked = lock(userId, groupId);
    TransactionGroup group = locked.group();
    requireFixed(group, "Somente lançamentos fixos podem ser encerrados.");
    boolean card = locked.card();
    LocalDate end = endMonth.atDay(1);
    List<LocalDate> removedMonths =
        transactions.findByGroupIdAndUserIdOrderByInstallmentNumber(groupId, userId).stream()
            .filter(t -> !t.isPaid() && t.getReferenceMonth().isAfter(end))
            .map(Transaction::getReferenceMonth)
            .distinct()
            .toList();
    group.setEndMonth(end);
    groups.saveAndFlush(group);
    transactions.deletePendingAfter(groupId, userId, end);
    if (card) {
      guard.assertNotOverpaid(userId, group.getAccountId(), removedMonths);
    }
    events.publishEvent(new FinancialDataChangedEvent(userId));
    return get(userId, groupId);
  }

  /**
   * Antecipa parcelas futuras pendentes de uma compra parcelada em cartão de crédito ou crediário,
   * com aplicação opcional de desconto proporcional e recálculo do total do grupo.
   */
  @Transactional
  public GroupView anticipate(long userId, long groupId, AnticipateRequest request) {
    incomeSettlement.settleDue(userId);
    long accountId = groups.findAccountId(groupId, userId).orElseThrow(this::groupNotFound);
    // Trava a conta antes do grupo (ordem única de travas).
    Account account =
        accounts
            .findForUpdate(accountId, userId)
            .orElseThrow(() -> ApiException.notFound("Conta não encontrada."));
    TransactionGroup group = groups.findForUpdate(groupId, userId).orElseThrow(this::groupNotFound);

    if (group.getRecurrenceType() != RecurrenceType.INSTALLMENT) {
      throw ApiException.validation("Somente compras parceladas podem ter parcelas antecipadas.");
    }
    if (!account.isCreditCard() && !account.isStoreCredit()) {
      throw ApiException.validation(
          "A antecipação de parcelas está disponível apenas para cartão de crédito e crediário.");
    }

    LocalDate targetDueDate;
    LocalDate targetRefMonth = null;
    if (account.isCreditCard()) {
      if (request.targetReferenceMonth() == null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("targetReferenceMonth", "Informe o mês da fatura de destino.");
      }
      if (request.targetDueDate() != null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "targetDueDate",
                "Para cartão de crédito, informe apenas o mês da fatura de destino.");
      }
      YearMonth targetMonth = request.targetReferenceMonth();
      targetRefMonth = targetMonth.atDay(1);
      targetDueDate = targetMonth.atDay(Math.min(account.getDueDay(), targetMonth.lengthOfMonth()));
      if (transactions.invoiceItemCount(userId, account.getId(), targetRefMonth) > 0
          && guard.amounts(userId, account.getId(), targetRefMonth).remaining().signum() <= 0) {
        throw new ApiException(
            ErrorCode.CONFLICT,
            "A fatura de destino já está quitada. Escolha outra fatura ou desfaça o pagamento antes.");
      }
    } else {
      if (request.targetDueDate() == null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError("targetDueDate", "Informe a data de vencimento de destino.");
      }
      if (request.targetReferenceMonth() != null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "targetReferenceMonth",
                "Para crediário, informe apenas a data de vencimento de destino.");
      }
      targetDueDate = request.targetDueDate();
    }

    List<Long> ids = request.transactionIds();
    if (new HashSet<>(ids).size() != ids.size()) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("transactionIds", "Há parcelas repetidas na seleção.");
    }

    List<Transaction> all =
        transactions.findByGroupIdAndUserIdOrderByInstallmentNumber(groupId, userId);
    Map<Long, Transaction> byId = new HashMap<>(all.size());
    for (Transaction tx : all) {
      byId.put(tx.getId(), tx);
    }

    List<Transaction> selected = new ArrayList<>(ids.size());
    for (Long id : ids) {
      Transaction tx = byId.get(id);
      if (tx == null) {
        throw ApiException.validation("Há campos inválidos.")
            .withFieldError(
                "transactionIds", "Uma ou mais parcelas não pertencem a este lançamento.");
      }
      selected.add(tx);
    }
    selected.sort(Comparator.comparingInt(Transaction::getInstallmentNumber));

    for (Transaction tx : selected) {
      if (tx.isPaid() || tx.getSettledByPaymentId() != null) {
        throw new ApiException(
            ErrorCode.CONFLICT, "Apenas parcelas pendentes podem ser antecipadas.");
      }
      if (account.isCreditCard()) {
        if (!targetRefMonth.isBefore(tx.getReferenceMonth())) {
          throw ApiException.validation("Há campos inválidos.")
              .withFieldError(
                  "targetReferenceMonth",
                  "A fatura de destino deve ser anterior às parcelas selecionadas.");
        }
      } else {
        if (!targetDueDate.isBefore(tx.getDueDate())) {
          throw ApiException.validation("Há campos inválidos.")
              .withFieldError(
                  "targetDueDate",
                  "A data de destino deve ser anterior ao vencimento das parcelas selecionadas.");
        }
      }
    }

    BigDecimal discount =
        request.discountAmount() == null ? BigDecimal.ZERO : request.discountAmount();
    if (discount.signum() < 0) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError("discountAmount", "O desconto não pode ser negativo.");
    }
    List<BigDecimal> originalAmounts = selected.stream().map(Transaction::getAmount).toList();
    BigDecimal originalSum = originalAmounts.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
    BigDecimal maxDiscount = originalSum.subtract(BigDecimal.valueOf(selected.size(), 2));
    if (discount.compareTo(maxDiscount) > 0) {
      throw ApiException.validation("Há campos inválidos.")
          .withFieldError(
              "discountAmount",
              "O desconto ultrapassa o limite permitido (mínimo de R$ 0,01 por parcela).");
    }

    List<LocalDate> sourceMonths =
        selected.stream().map(Transaction::getReferenceMonth).distinct().toList();
    List<BigDecimal> newAmounts =
        InstallmentAnticipationCalculator.applyDiscount(originalAmounts, discount);

    for (int i = 0; i < selected.size(); i++) {
      Transaction tx = selected.get(i);
      tx.releaseMonthSlot();
      tx.reschedule(targetDueDate);
      tx.setAmount(newAmounts.get(i));
      if (discount.signum() > 0) {
        splitService.rescaleForTransaction(userId, tx);
      }
    }

    BigDecimal newGroupTotal =
        all.stream().map(Transaction::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
    group.setTotalAmount(newGroupTotal);

    groups.saveAndFlush(group);
    transactions.saveAll(selected);
    transactions.flush();

    if (account.isCreditCard()) {
      guard.assertNotOverpaid(userId, account.getId(), sourceMonths);
    }

    events.publishEvent(new FinancialDataChangedEvent(userId));
    return view(userId, groupId);
  }

  @Transactional
  public GroupImpact impact(long userId, long groupId) {
    incomeSettlement.settleDue(userId);
    load(userId, groupId);
    return new GroupImpact(
        transactions.countByStatus(groupId, userId, TransactionStatus.PAID),
        transactions.countByStatus(groupId, userId, TransactionStatus.PENDING),
        transactions.sumByStatus(groupId, userId, TransactionStatus.PAID),
        transactions.sumByStatus(groupId, userId, TransactionStatus.PENDING));
  }

  /**
   * Exclui as ocorrências pendentes; as já pagas são preservadas. Se não restar nenhuma, o grupo
   * também é excluído; se restarem pagas num lançamento fixo, ele é encerrado no último mês pago
   * para que a rotina não volte a gerar ocorrências. Receita avulsa é a exceção: some por inteiro,
   * inclusive a já recebida (a receita recebida deixa de compor o saldo da conta).
   */
  @Transactional
  public void delete(long userId, long groupId, boolean confirm) {
    incomeSettlement.settleDue(userId);
    Locked locked = lock(userId, groupId);
    TransactionGroup group = locked.group();
    if (!confirm) {
      throw ApiException.validation("Confirme a exclusão.")
          .withFieldError("confirm", "A exclusão precisa ser confirmada.");
    }
    boolean card = locked.card();
    if (!card
        && group.getRecurrenceType() == RecurrenceType.VARIABLE
        && categories
            .findByIdAndUserId(group.getCategoryId(), userId)
            .filter(c -> c.getType() == CategoryType.INCOME)
            .isPresent()) {
      transactions.deleteAllOfGroup(groupId, userId);
      groups.delete(group);
      groups.flush();
      events.publishEvent(new FinancialDataChangedEvent(userId));
      return;
    }
    List<LocalDate> removedMonths =
        transactions.findByGroupIdAndUserIdOrderByInstallmentNumber(groupId, userId).stream()
            .filter(t -> !t.isPaid())
            .map(Transaction::getReferenceMonth)
            .distinct()
            .toList();
    transactions.deletePendingOfGroup(groupId, userId);
    if (card) {
      guard.assertNotOverpaid(userId, group.getAccountId(), removedMonths);
    }
    LocalDate lastPaid = transactions.lastPaidMonth(groupId, userId);
    if (lastPaid == null) {
      groups.delete(group);
      groups.flush();
    } else if (group.getRecurrenceType() == RecurrenceType.FIXED) {
      // No semanal o mês da última paga ainda tem datas que a rotina recriaria: fecha a geração.
      group.setEndMonth(lastPaid);
      group.closeGeneration();
      groups.saveAndFlush(group);
    }
    events.publishEvent(new FinancialDataChangedEvent(userId));
  }

  /**
   * Completa a janela de ocorrências de todos os lançamentos fixos em contas ativas, uma transação
   * por grupo: a falha de um não impede os demais.
   */
  public int topUpFixed() {
    int created = 0;
    int failed = 0;
    Set<String> failureTypes = new TreeSet<>();
    for (TransactionGroup candidate : groups.findFixedOfActiveAccounts()) {
      long userId = candidate.getUserId();
      long groupId = candidate.getId();
      try {
        created +=
            transaction.execute(status -> topUpGroup(userId, groupId, candidate.getAccountId()));
      } catch (RuntimeException e) {
        failed++;
        failureTypes.add(e.getClass().getSimpleName());
      }
    }
    if (failed > 0) {
      // Consulta entre usuários: só contagem e tipo, sem identificadores nem a mensagem do banco.
      log.warn(
          "Falha ao completar {} lançamento(s) fixo(s): {}",
          failed,
          String.join(", ", failureTypes));
    }
    return created;
  }

  private int topUpGroup(long userId, long groupId, long accountId) {
    guard.lockIfCard(userId, accountId);
    TransactionGroup group = groups.findForUpdate(groupId, userId).orElse(null);
    if (group == null || group.isGenerationClosed()) {
      return 0;
    }
    Account account = accounts.findByIdAndUserId(accountId, userId).orElseThrow();
    if (!account.isActive()) {
      return 0;
    }
    int next = transactions.maxInstallment(groupId);
    List<LocalDate> dates = fixedDueDates(group, account, next);
    return saveFixed(group, next, dates.subList(0, Math.min(dates.size(), MAX_FIXED_PER_CALL)))
        .size();
  }

  /** Trava a conta do grupo e depois o grupo (ordem única de travas). */
  private Locked lock(long userId, long groupId) {
    long accountId = groups.findAccountId(groupId, userId).orElseThrow(this::groupNotFound);
    boolean card = guard.lockIfCard(userId, accountId).isPresent();
    return new Locked(groups.findForUpdate(groupId, userId).orElseThrow(this::groupNotFound), card);
  }

  private record Locked(TransactionGroup group, boolean card) {}

  private ApiException groupNotFound() {
    return ApiException.notFound("Lançamento não encontrado.");
  }

  private TransactionGroup load(long userId, long groupId) {
    return groups.findByIdAndUserId(groupId, userId).orElseThrow(this::groupNotFound);
  }

  private Account activeAccount(long userId, long accountId) {
    Account account =
        accounts
            .findByIdAndUserId(accountId, userId)
            .orElseThrow(() -> ApiException.notFound("Conta não encontrada."));
    if (!account.isActive()) {
      throw new ApiException(
          ErrorCode.ACCOUNT_INACTIVE,
          "A conta está inativa. Reative-a para registrar lançamentos.");
    }
    return account;
  }

  private static void requireFixed(TransactionGroup group, String message) {
    if (group.getRecurrenceType() != RecurrenceType.FIXED) {
      throw ApiException.validation(message);
    }
  }

  static BigDecimal zeroIfNull(BigDecimal value) {
    return value == null ? BigDecimal.ZERO : value;
  }
}
