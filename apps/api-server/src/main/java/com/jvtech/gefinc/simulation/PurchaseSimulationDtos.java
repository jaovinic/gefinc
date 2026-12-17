package com.jvtech.gefinc.simulation;

import com.jvtech.gefinc.budget.BudgetStatus;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

/** DTOs da simulação de compra. Todos os records ocultam valores em {@code toString()} (FR-003). */
public final class PurchaseSimulationDtos {

  private PurchaseSimulationDtos() {}

  public enum CardLimitStatus {
    OK,
    WARNING,
    EXCEEDED,
    NO_LIMIT
  }

  public record PurchaseSimulationInput(
      @NotNull(message = "Informe o valor da compra.")
          @DecimalMin(value = "0.01", message = "Informe um valor maior que zero.")
          @Digits(integer = 17, fraction = 2, message = "Valor inválido.")
          BigDecimal amount,
      @Min(value = 1, message = "A quantidade de parcelas deve estar entre 1 e 24.")
          @Max(value = 24, message = "A quantidade de parcelas deve estar entre 1 e 24.")
          Integer installments,
      @NotNull(message = "Informe a conta.") Long accountId,
      @NotNull(message = "Informe a categoria.") Long categoryId,
      LocalDate purchaseDate,
      LocalDate firstDueDate,
      @Size(max = 120, message = "A descrição deve ter no máximo 120 caracteres.")
          String description) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "PurchaseSimulationInput[REDACTED]";
    }
  }

  public record SimulationAlert(SimulationVerdict severity, String code, String message) {
    /** Sem dados do usuário em logs: o conteúdo nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "SimulationAlert[REDACTED]";
    }
  }

  public record SimulatedInstallment(
      int number, BigDecimal amount, LocalDate dueDate, YearMonth referenceMonth) {
    /** Sem dados do usuário em logs: o valor nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "SimulatedInstallment[REDACTED]";
    }
  }

  public record CardLimitImpact(
      long accountId,
      String accountName,
      BigDecimal creditLimit,
      BigDecimal usedBefore,
      BigDecimal usedAfter,
      BigDecimal availableBefore,
      BigDecimal availableAfter,
      Double usagePercentBefore,
      Double usagePercentAfter,
      CardLimitStatus status) {
    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "CardLimitImpact[REDACTED]";
    }
  }

  public record BudgetMonthImpact(
      YearMonth month,
      BigDecimal limitAmount,
      BigDecimal spentBefore,
      BigDecimal spentAfter,
      BigDecimal remainingAfter,
      double usagePercentBefore,
      double usagePercentAfter,
      BudgetStatus statusBefore,
      BudgetStatus statusAfter) {
    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "BudgetMonthImpact[REDACTED]";
    }
  }

  public record BudgetImpact(
      long categoryId,
      String categoryName,
      BudgetStatus worstStatus,
      List<BudgetMonthImpact> months) {
    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "BudgetImpact[REDACTED]";
    }
  }

  public record CashflowMonthImpact(
      YearMonth month,
      BigDecimal addedExpense,
      BigDecimal projectedEndBalanceBefore,
      BigDecimal projectedEndBalanceAfter) {
    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "CashflowMonthImpact[REDACTED]";
    }
  }

  public record CashflowImpact(
      boolean affectsBalance,
      int monthsCount,
      BigDecimal lowestBalanceBefore,
      BigDecimal lowestBalanceAfter,
      YearMonth lowestBalanceMonthAfter,
      boolean goesNegative,
      YearMonth firstNegativeMonth,
      List<CashflowMonthImpact> months) {
    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "CashflowImpact[REDACTED]";
    }
  }

  public record IncomeCommitmentImpact(
      YearMonth month,
      BigDecimal totalIncome,
      BigDecimal committedBefore,
      BigDecimal committedAfter,
      BigDecimal freeMarginBefore,
      BigDecimal freeMarginAfter,
      Double ratioBefore,
      Double ratioAfter,
      SimulationVerdict verdict) {
    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "IncomeCommitmentImpact[REDACTED]";
    }
  }

  public record PurchaseSimulationResult(
      SimulationVerdict verdict,
      String summary,
      List<SimulationAlert> alerts,
      List<SimulatedInstallment> installments,
      CardLimitImpact cardLimitImpact,
      BudgetImpact budgetImpact,
      CashflowImpact cashflowImpact,
      IncomeCommitmentImpact incomeCommitmentImpact) {
    /** Sem dados do usuário em logs: os valores nunca são impressos (FR-003). */
    @Override
    public String toString() {
      return "PurchaseSimulationResult[REDACTED]";
    }
  }
}
