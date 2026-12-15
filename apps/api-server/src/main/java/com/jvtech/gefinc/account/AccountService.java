package com.jvtech.gefinc.account;

import com.jvtech.gefinc.account.AccountDtos.AccountInput;
import com.jvtech.gefinc.account.AccountDtos.AccountResponse;
import com.jvtech.gefinc.account.AccountDtos.AccountUpdate;
import com.jvtech.gefinc.account.AccountDtos.AccountUsage;
import com.jvtech.gefinc.account.AccountDtos.LinkedCard;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.goal.GoalContributionRepository;
import com.jvtech.gefinc.invoice.CardLimitCalculator;
import com.jvtech.gefinc.invoice.CardLimitCalculator.LimitSnapshot;
import com.jvtech.gefinc.invoice.InvoicePaymentRepository;
import com.jvtech.gefinc.transaction.TransactionGroupRepository;
import com.jvtech.gefinc.transaction.TransactionRepository;
import com.jvtech.gefinc.transfer.TransferRepository;
import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountService {

  private final AccountRepository accounts;
  private final TransactionRepository transactions;
  private final TransactionGroupRepository groups;
  private final InvoicePaymentRepository payments;
  private final TransferRepository transfers;
  private final GoalContributionRepository goalContributions;
  private final CardLimitCalculator cardLimits;
  private final ApplicationEventPublisher events;

  public AccountService(
      AccountRepository accounts,
      TransactionRepository transactions,
      TransactionGroupRepository groups,
      InvoicePaymentRepository payments,
      TransferRepository transfers,
      GoalContributionRepository goalContributions,
      CardLimitCalculator cardLimits,
      ApplicationEventPublisher events) {
    this.accounts = accounts;
    this.transactions = transactions;
    this.groups = groups;
    this.payments = payments;
    this.transfers = transfers;
    this.goalContributions = goalContributions;
    this.cardLimits = cardLimits;
    this.events = events;
  }

  @Transactional(readOnly = true)
  public List<Account> list(long userId, boolean includeInactive) {
    return includeInactive ? accounts.findAllOfUser(userId) : accounts.findActiveOfUser(userId);
  }

  @Transactional(readOnly = true)
  public Account get(long userId, long id) {
    return accounts
        .findByIdAndUserId(id, userId)
        .orElseThrow(() -> ApiException.notFound("Conta não encontrada."));
  }

  @Transactional
  public Account create(long userId, AccountInput input) {
    String name = input.name().strip();
    validateDays(input.type(), input.closingDay(), input.dueDay());
    validateOpeningBalance(input.type(), input.openingBalance());
    validateIncludeInBalance(input.type(), input.includeInBalance());
    validateCreditLimit(input.type(), input.creditLimit());
    validateProfile(userId, input.type(), input.holderType(), input.bankAccountId(), true, null);
    assertNameFree(userId, name, null);
    try {
      Account account = new Account(userId, name, input.type(), input.closingDay(), input.dueDay());
      account.changeProfile(
          holderOrDefault(input.type(), input.holderType(), HolderType.PF),
          input.icon(),
          input.bankAccountId());
      account.changeColor(normalizeColor(input.colorHex()));
      if (input.openingBalance() != null) {
        account.setOpeningBalance(input.openingBalance());
      }
      if (input.includeInBalance() != null) {
        account.setIncludeInBalance(input.includeInBalance());
      }
      account.setCreditLimit(input.creditLimit());
      return accounts.saveAndFlush(account);
    } catch (DataIntegrityViolationException e) {
      throw nameTaken();
    }
  }

  @Transactional
  public Account update(long userId, long id, AccountUpdate input) {
    Account account = get(userId, id);
    if (account.getVersion() != input.version()) {
      throw new ApiException(
          ErrorCode.STALE_VERSION,
          "A conta foi alterada em outro lugar. Recarregue e tente novamente.");
    }
    if (input.type() != account.getType()) {
      throw ApiException.validation("O tipo da conta não pode ser alterado.")
          .withFieldError("type", "O tipo da conta não pode ser alterado.");
    }
    String name = input.name().strip();
    validateDays(account.getType(), input.closingDay(), input.dueDay());
    validateOpeningBalance(account.getType(), input.openingBalance());
    validateIncludeInBalance(account.getType(), input.includeInBalance());
    validateCreditLimit(account.getType(), input.creditLimit());
    // Cor ausente mantém a atual; "" remove; qualquer outro valor (#RRGGBB) substitui.
    String color =
        input.colorHex() == null ? account.getColorHex() : normalizeColor(input.colorHex());
    boolean cardFieldsUnchanged =
        account.isCreditCard()
            && name.equals(account.getName())
            && Objects.equals(account.getClosingDay(), input.closingDay())
            && Objects.equals(account.getDueDay(), input.dueDay())
            && Objects.equals(account.getColorHex(), color)
            && (input.includeInBalance() == null
                || input.includeInBalance() == account.isIncludeInBalance())
            && (input.icon() == null
                || input.icon() == AccountIcon.defaultFor(account.getType(), null)
                || input.icon() == account.getIcon());
    boolean onlyActiveChanged =
        cardFieldsUnchanged
            && account.getBankAccountId() == null
            && input.bankAccountId() == null
            && (input.creditLimit() == null
                || sameAmount(account.getCreditLimit(), input.creditLimit()));
    boolean onlyActiveToggled =
        cardFieldsUnchanged
            && Objects.equals(account.getBankAccountId(), input.bankAccountId())
            && input.active() != account.isActive()
            && input.creditLimit() == null;
    // Cartão anterior ao vínculo: só ativar/inativar dispensa informar a conta bancária.
    validateProfile(
        userId,
        account.getType(),
        input.holderType(),
        input.bankAccountId(),
        !onlyActiveChanged,
        account);
    if (input.active()) {
      assertNameFree(userId, name, account.getId());
    }
    boolean daysChanged =
        account.isCreditCard()
            && (!Objects.equals(account.getClosingDay(), input.closingDay())
                || !Objects.equals(account.getDueDay(), input.dueDay()));
    account.rename(name);
    account.changeDays(input.closingDay(), input.dueDay());
    if (!onlyActiveChanged) {
      // Cliente antigo não envia o titular de dinheiro e crediário: mantém o atual.
      account.changeProfile(
          holderOrDefault(account.getType(), input.holderType(), account.getHolderType()),
          input.icon(),
          input.bankAccountId());
      account.changeColor(color);
      if (!onlyActiveToggled) {
        account.setCreditLimit(input.creditLimit());
      }
    }
    if (input.openingBalance() != null) {
      account.setOpeningBalance(input.openingBalance());
    }
    if (input.includeInBalance() != null) {
      account.setIncludeInBalance(input.includeInBalance());
    }
    account.setActive(input.active());
    try {
      accounts.saveAndFlush(account);
    } catch (DataIntegrityViolationException e) {
      throw nameTaken();
    }
    if (daysChanged) {
      events.publishEvent(new CardDaysChangedEvent(userId, account.getId()));
    }
    return account;
  }

  /**
   * Prévia da exclusão: contagens do que impede excluir a conta (lançamentos, pagamentos de fatura,
   * transferências, cartões vinculados e saldo inicial). Só leitura; o servidor refaz a checagem ao
   * excluir.
   */
  @Transactional(readOnly = true)
  public AccountUsage usage(long userId, long id) {
    return usageOf(userId, get(userId, id));
  }

  /**
   * Exclui a conta somente se ela não tem nenhum dado relacionado: lançamentos (ou grupos),
   * pagamentos de fatura, transferências (como origem ou destino), movimentações de meta, cartões
   * vinculados e saldo inicial diferente de zero. Caso contrário a resposta é {@code 409}: o
   * usuário deve inativar a conta em vez de excluí-la (FR-013). A checagem e a exclusão ocorrem na
   * mesma transação, com a linha da conta travada.
   */
  @Transactional
  public void delete(long userId, long id) {
    Account account =
        accounts
            .findForUpdate(id, userId)
            .orElseThrow(() -> ApiException.notFound("Conta não encontrada."));
    AccountUsage usage = usageOf(userId, account);
    if (!usage.canDelete()) {
      throw blocked(usage);
    }
    try {
      accounts.delete(account);
      accounts.flush();
    } catch (DataIntegrityViolationException e) {
      throw new ApiException(
          ErrorCode.ACCOUNT_IN_USE,
          "Esta conta passou a ter lançamentos. Inative-a para preservar o histórico.");
    }
  }

  private AccountUsage usageOf(long userId, Account account) {
    long id = account.getId();
    long groupCount = groups.countByAccount(userId, id);
    // Todo grupo tem ocorrências; o número exibido são as ocorrências (grupos só como reserva).
    long transactionCount = Math.max(transactions.countByAccount(userId, id), groupCount);
    long paymentCount = payments.countByUserIdAndAccountId(userId, id);
    long transferCount = transfers.countByAccount(userId, id);
    long goalMovementCount = goalContributions.countByAccount(userId, id);
    List<LinkedCard> cards =
        accounts.findCardsOfBank(userId, id).stream()
            .map(c -> new LinkedCard(c.getId(), c.getName()))
            .toList();
    BigDecimal opening =
        account.getOpeningBalance() == null ? BigDecimal.ZERO : account.getOpeningBalance();
    boolean canDelete =
        transactionCount == 0
            && paymentCount == 0
            && transferCount == 0
            && goalMovementCount == 0
            && cards.isEmpty()
            && opening.signum() == 0;
    return new AccountUsage(
        canDelete,
        transactionCount,
        paymentCount,
        transferCount,
        goalMovementCount,
        cards,
        opening);
  }

  private static ApiException blocked(AccountUsage usage) {
    List<String> parts = new ArrayList<>();
    if (usage.transactionCount() > 0) {
      parts.add(plural(usage.transactionCount(), "lançamento", "lançamentos"));
    }
    if (usage.invoicePaymentCount() > 0) {
      parts.add(plural(usage.invoicePaymentCount(), "pagamento de fatura", "pagamentos de fatura"));
    }
    if (usage.transferCount() > 0) {
      parts.add(plural(usage.transferCount(), "transferência", "transferências"));
    }
    if (usage.goalMovementCount() > 0) {
      parts.add(plural(usage.goalMovementCount(), "movimentação de meta", "movimentações de meta"));
    }
    if (!usage.linkedCards().isEmpty()) {
      String names =
          usage.linkedCards().stream().map(LinkedCard::name).collect(Collectors.joining(", "));
      parts.add(
          (usage.linkedCards().size() == 1 ? "cartão vinculado (" : "cartões vinculados (")
              + names
              + ")");
    }
    boolean hasOpeningBalance = usage.openingBalance().signum() != 0;
    boolean hasHistory = !parts.isEmpty();
    if (hasOpeningBalance) {
      parts.add("saldo inicial de " + formatMoney(usage.openingBalance()));
    }
    String list =
        parts.size() == 1
            ? parts.get(0)
            : String.join(", ", parts.subList(0, parts.size() - 1))
                + " e "
                + parts.get(parts.size() - 1);
    String advice =
        hasHistory
            ? " Inative a conta para preservar o histórico."
            : " Zere o saldo inicial para poder excluir.";
    return new ApiException(
            ErrorCode.ACCOUNT_IN_USE,
            "Esta conta não pode ser excluída: possui " + list + "." + advice)
        .with("transactionCount", usage.transactionCount())
        .with("invoicePaymentCount", usage.invoicePaymentCount())
        .with("transferCount", usage.transferCount())
        .with("goalMovementCount", usage.goalMovementCount())
        .with("linkedCardCount", usage.linkedCards().size())
        .with("hasOpeningBalance", hasOpeningBalance);
  }

  private static String plural(long n, String one, String many) {
    return n + " " + (n == 1 ? one : many);
  }

  private static String formatMoney(BigDecimal value) {
    DecimalFormat format =
        new DecimalFormat(
            "#,##0.00", DecimalFormatSymbols.getInstance(Locale.forLanguageTag("pt-BR")));
    return (value.signum() < 0 ? "-" : "") + "R$ " + format.format(value.abs());
  }

  /** Resposta de uma conta, já com o titular herdado e o nome da conta bancária do cartão. */
  @Transactional(readOnly = true)
  public AccountResponse response(long userId, Account account) {
    Account bank =
        account.getBankAccountId() == null
            ? null
            : accounts.findByIdAndUserId(account.getBankAccountId(), userId).orElse(null);
    LimitSnapshot limit =
        account.isCreditCard()
            ? CardLimitCalculator.snapshot(account, cardLimits.usedLimit(userId, account.getId()))
            : LimitSnapshot.NONE;
    return AccountResponse.of(account, bank, limit);
  }

  /** Respostas de várias contas, resolvendo as contas bancárias dos cartões de uma só vez. */
  @Transactional(readOnly = true)
  public List<AccountResponse> responses(long userId, List<Account> list) {
    Map<Long, Account> byId =
        accounts.findAllOfUser(userId).stream()
            .collect(Collectors.toMap(Account::getId, Function.identity()));
    List<Long> cardIds = list.stream().filter(Account::isCreditCard).map(Account::getId).toList();
    Map<Long, BigDecimal> usedByCard = cardLimits.usedLimits(userId, cardIds);
    return list.stream()
        .map(
            a ->
                AccountResponse.of(
                    a,
                    a.getBankAccountId() == null ? null : byId.get(a.getBankAccountId()),
                    a.isCreditCard()
                        ? CardLimitCalculator.snapshot(a, usedByCard.get(a.getId()))
                        : LimitSnapshot.NONE))
        .toList();
  }

  /** Titular informado ou, se ausente, o padrão; cartão nunca tem titular próprio. */
  private static HolderType holderOrDefault(
      AccountType type, HolderType informed, HolderType fallback) {
    if (informed != null) {
      return informed;
    }
    return type.hasOwnHolder() ? fallback : null;
  }

  /**
   * Titular (obrigatório na conta bancária, opcional em dinheiro e crediário, proibido no cartão) e
   * vínculo do cartão. A conta bancária vinculada precisa ser do mesmo usuário (senão 404), do tipo
   * conta bancária e ativa quando o vínculo é novo.
   */
  private void validateProfile(
      long userId,
      AccountType type,
      HolderType holderType,
      Long bankAccountId,
      boolean requireBank,
      Account current) {
    ApiException error = null;
    if (type == AccountType.CHECKING) {
      if (holderType == null) {
        error = field(error, "holderType", "Informe se a conta é de pessoa física ou jurídica.");
      }
      if (bankAccountId != null) {
        error = field(error, "bankAccountId", "Somente cartões de crédito têm conta vinculada.");
      }
    } else {
      if (!type.hasOwnHolder() && holderType != null) {
        error = field(error, "holderType", "O cartão herda o titular da conta bancária vinculada.");
      }
      if (type != AccountType.CREDIT_CARD && bankAccountId != null) {
        error = field(error, "bankAccountId", "Somente cartões de crédito têm conta vinculada.");
      }
      if (type == AccountType.CREDIT_CARD && bankAccountId == null && requireBank) {
        error = field(error, "bankAccountId", "Escolha a conta bancária do cartão.");
      }
    }
    if (error != null) {
      throw error;
    }
    if (type == AccountType.CREDIT_CARD && bankAccountId != null) {
      Account bank =
          accounts
              .findByIdAndUserId(bankAccountId, userId)
              .orElseThrow(() -> ApiException.notFound("Conta bancária não encontrada."));
      if (bank.getType() != AccountType.CHECKING) {
        throw field(null, "bankAccountId", "Escolha uma conta bancária para o cartão.");
      }
      boolean unchanged = current != null && bankAccountId.equals(current.getBankAccountId());
      if (!bank.isActive() && !unchanged) {
        throw new ApiException(
                ErrorCode.ACCOUNT_INACTIVE, "A conta bancária escolhida está inativa.")
            .withFieldError("bankAccountId", "A conta bancária escolhida está inativa.");
      }
    }
  }

  /** {@code #RRGGBB} em maiúsculas; ausente ou vazio vira {@code null} (sem cor personalizada). */
  private static String normalizeColor(String colorHex) {
    return colorHex == null || colorHex.isEmpty() ? null : colorHex.toUpperCase(Locale.ROOT);
  }

  private void validateDays(AccountType type, Integer closingDay, Integer dueDay) {
    ApiException error = null;
    if (type == AccountType.CREDIT_CARD) {
      if (closingDay == null) {
        error = field(error, "closingDay", "Informe o dia de fechamento da fatura.");
      }
      if (dueDay == null) {
        error = field(error, "dueDay", "Informe o dia de vencimento da fatura.");
      }
    } else {
      if (closingDay != null) {
        error = field(error, "closingDay", "Somente cartões de crédito têm dia de fechamento.");
      }
      if (dueDay != null) {
        error = field(error, "dueDay", "Somente cartões de crédito têm dia de vencimento.");
      }
    }
    if (error != null) {
      throw error;
    }
  }

  /** Contas que não guardam saldo (cartão de crédito e crediário) não têm saldo inicial. */
  private void validateOpeningBalance(AccountType type, BigDecimal openingBalance) {
    if (!type.holdsBalance() && openingBalance != null && openingBalance.signum() != 0) {
      String message =
          type == AccountType.CREDIT_CARD
              ? "Cartão de crédito não tem saldo inicial."
              : "Crediário não tem saldo inicial.";
      throw field(null, "openingBalance", message);
    }
  }

  /**
   * Contas que não guardam saldo (cartão de crédito e crediário) não entram no Saldo Geral e não
   * aceitam {@code includeInBalance=false}.
   */
  private void validateIncludeInBalance(AccountType type, Boolean includeInBalance) {
    if (!type.holdsBalance() && Boolean.FALSE.equals(includeInBalance)) {
      String message =
          type == AccountType.CREDIT_CARD
              ? "Cartão de crédito não entra no Saldo Geral."
              : "Crediário não entra no Saldo Geral.";
      throw field(null, "includeInBalance", message);
    }
  }

  /** Limite de crédito opcional: aceito apenas em cartões de crédito e sempre maior que zero. */
  private void validateCreditLimit(AccountType type, BigDecimal creditLimit) {
    if (creditLimit == null) {
      return;
    }
    if (type != AccountType.CREDIT_CARD) {
      throw field(null, "creditLimit", "Somente cartões de crédito têm limite de crédito.");
    }
    if (creditLimit.signum() <= 0) {
      throw field(null, "creditLimit", "O limite deve ser maior que zero.");
    }
  }

  private static boolean sameAmount(BigDecimal a, BigDecimal b) {
    return a == null ? b == null : (b != null && a.compareTo(b) == 0);
  }

  private static ApiException field(ApiException error, String field, String message) {
    ApiException e = error == null ? ApiException.validation("Há campos inválidos.") : error;
    return e.withFieldError(field, message);
  }

  private void assertNameFree(long userId, String name, Long excludeId) {
    if (accounts.activeNameExists(userId, name, excludeId)) {
      throw nameTaken();
    }
  }

  private static ApiException nameTaken() {
    return new ApiException(
        ErrorCode.ACCOUNT_NAME_TAKEN, "Já existe uma conta ativa com este nome.");
  }
}
