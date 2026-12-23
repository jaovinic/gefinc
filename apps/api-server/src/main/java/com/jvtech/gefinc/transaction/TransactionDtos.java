package com.jvtech.gefinc.transaction;

import com.jvtech.gefinc.common.validation.NoNul;
import com.jvtech.gefinc.tag.TagDtos.TagResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

/** Corpos de requisição e resposta de lançamentos, conforme o contrato OpenAPI. */
public final class TransactionDtos {

  private TransactionDtos() {}

  private static final String POSITIVE = "O valor deve ser maior que zero.";

  public record SplitInput(
      @NotNull(message = "Informe a categoria da fatia.") Long categoryId,
      @NotNull(message = "Informe o valor da fatia.")
          @DecimalMin(value = "0.01", message = POSITIVE)
          @Digits(integer = 15, fraction = 2, message = "Valor fora do limite permitido.")
          BigDecimal amount,
      @NoNul @Size(max = 120, message = "Observação da fatia muito longa.") String note) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "SplitInput[REDACTED]";
    }
  }

  public record SplitResponse(long id, long categoryId, BigDecimal amount, String note) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "SplitResponse[REDACTED]";
    }
  }

  public record GroupInput(
      @NotBlank(message = "Informe a descrição.")
          @Size(max = 120, message = "Descrição muito longa.")
          String description,
      @NotNull(message = "Informe o tipo de lançamento.") RecurrenceType recurrenceType,
      @NotNull(message = "Informe o valor.")
          @DecimalMin(value = "0.01", message = POSITIVE)
          @Digits(integer = 15, fraction = 2, message = "Valor fora do limite permitido.")
          BigDecimal totalAmount,
      @Min(value = 1, message = "Quantidade de parcelas inválida.")
          @Max(value = 120, message = "No máximo 120 parcelas.")
          Integer totalInstallments,
      @NotNull(message = "Informe a conta.") Long accountId,
      @NotNull(message = "Informe a categoria.") Long categoryId,
      @NotNull(message = "Informe a data da compra.") LocalDate purchaseDate,
      LocalDate firstDueDate,
      Boolean payNow,
      RecurrenceFrequency recurrenceFrequency,
      @NoNul @Size(max = 500, message = "Observação muito longa.") String notes,
      @Size(max = 20, message = "No máximo 20 tags por lançamento.") List<Long> tagIds,
      @Size(max = 20, message = "No máximo 20 categorias na divisão.")
          List<@Valid SplitInput> splits) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "GroupInput[REDACTED]";
    }
  }

  public record GroupUpdate(
      @NotBlank(message = "Informe a descrição.")
          @Size(max = 120, message = "Descrição muito longa.")
          String description,
      @NotNull(message = "Informe a categoria.") Long categoryId,
      @NoNul @Size(max = 500, message = "Observação muito longa.") String notes,
      @Size(max = 20, message = "No máximo 20 tags por lançamento.") List<Long> tagIds,
      @NotNull(message = "Informe a versão.") Long version) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "GroupUpdate[REDACTED]";
    }
  }

  /** Alteração das ocorrências não pagas dali em diante: valor, categoria ou os dois. */
  public record AmountChange(
      @NotNull(message = "Informe o mês.") YearMonth fromMonth,
      @DecimalMin(value = "0.01", message = POSITIVE)
          @Digits(integer = 15, fraction = 2, message = "Valor fora do limite permitido.")
          BigDecimal amount,
      @Min(value = 1, message = "Ocorrência inválida.") Integer fromInstallmentNumber,
      Long categoryId) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "AmountChange[REDACTED]";
    }
  }

  public record EndRequest(@NotNull(message = "Informe o mês.") YearMonth endMonth) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "EndRequest[REDACTED]";
    }
  }

  public record AnticipateRequest(
      @NotNull(message = "Selecione ao menos uma parcela.")
          @Size(min = 1, max = 120, message = "Selecione entre 1 e 120 parcelas.")
          List<@NotNull(message = "Parcela inválida.") Long> transactionIds,
      YearMonth targetReferenceMonth,
      LocalDate targetDueDate,
      @DecimalMin(value = "0.00", message = "O desconto não pode ser negativo.")
          @Digits(integer = 15, fraction = 2, message = "Valor fora do limite permitido.")
          BigDecimal discountAmount) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "AnticipateRequest[REDACTED]";
    }
  }

  public record Patch(
      @Size(max = 120, message = "Descrição muito longa.") String description,
      @DecimalMin(value = "0.01", message = POSITIVE)
          @Digits(integer = 15, fraction = 2, message = "Valor fora do limite permitido.")
          BigDecimal amount,
      LocalDate dueDate,
      Long categoryId,
      @NoNul @Size(max = 500, message = "Observação muito longa.") String notes,
      @Size(max = 20, message = "No máximo 20 tags por lançamento.") List<Long> tagIds,
      @Size(max = 20, message = "No máximo 20 categorias na divisão.")
          List<@Valid SplitInput> splits,
      @NotNull(message = "Informe a versão.") Long version) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "Patch[REDACTED]";
    }
  }

  public record PayRequest(
      @NotNull(message = "Informe a data do pagamento.") LocalDate paymentDate,
      Long paidFromAccountId) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "PayRequest[REDACTED]";
    }
  }

  public record TransactionResponse(
      long id,
      long groupId,
      long accountId,
      long categoryId,
      String description,
      String notes,
      List<TagResponse> tags,
      List<SplitResponse> splits,
      RecurrenceType recurrenceType,
      RecurrenceFrequency recurrenceFrequency,
      int installmentNumber,
      int totalInstallments,
      BigDecimal amount,
      LocalDate dueDate,
      LocalDate paymentDate,
      Long paidFromAccountId,
      TransactionStatus status,
      Boolean settledByInvoicePayment,
      boolean overdue,
      long version) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TransactionResponse[REDACTED]";
    }
  }

  public record GroupDetailResponse(
      long id,
      String description,
      String notes,
      List<TagResponse> tags,
      RecurrenceType recurrenceType,
      RecurrenceFrequency recurrenceFrequency,
      int totalInstallments,
      BigDecimal totalAmount,
      long accountId,
      long categoryId,
      LocalDate purchaseDate,
      YearMonth endMonth,
      long version,
      List<TransactionResponse> transactions,
      Integer skippedSplitCount,
      List<Long> reassignedTransactionIds) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "GroupDetailResponse[REDACTED]";
    }
  }

  public record TransactionPage(
      List<TransactionResponse> content, int page, int size, long totalElements) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TransactionPage[REDACTED]";
    }
  }

  public record GroupImpact(
      long paidCount, long pendingCount, BigDecimal paidAmount, BigDecimal pendingAmount) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "GroupImpact[REDACTED]";
    }
  }
}
