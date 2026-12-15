package com.jvtech.gefinc.goal;

import com.jvtech.gefinc.account.AccountIcon;
import com.jvtech.gefinc.common.validation.NoNul;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** DTOs do módulo de metas financeiras. Todos os {@code toString()} são redatados (FR-003). */
public final class GoalDtos {

  private GoalDtos() {}

  public record GoalInput(
      @NotBlank(message = "Informe o nome da meta.")
          @NoNul
          @Size(max = 80, message = "O nome deve ter no máximo 80 caracteres.")
          String name,
      @NotNull(message = "Informe o valor-alvo.")
          @DecimalMin(value = "0.01", message = "O valor-alvo deve ser maior que zero.")
          @Digits(integer = 17, fraction = 2, message = "Valor inválido.")
          BigDecimal targetAmount,
      @DecimalMin(value = "0.00", message = "O valor inicial não pode ser negativo.")
          @Digits(integer = 17, fraction = 2, message = "Valor inválido.")
          BigDecimal initialAmount,
      LocalDate targetDate,
      AccountIcon icon,
      @Pattern(regexp = "^#[0-9A-Fa-f]{6}$", message = "Cor inválida. Use o formato #RRGGBB.")
          String colorHex) {
    @Override
    public String toString() {
      return "GoalInput[REDACTED]";
    }
  }

  public record GoalPatch(
      @NotNull(message = "Informe a versão da meta.") Long version,
      @NoNul @Size(max = 80, message = "O nome deve ter no máximo 80 caracteres.") String name,
      @DecimalMin(value = "0.01", message = "O valor-alvo deve ser maior que zero.")
          @Digits(integer = 17, fraction = 2, message = "Valor inválido.")
          BigDecimal targetAmount,
      LocalDate targetDate,
      Boolean clearTargetDate,
      AccountIcon icon,
      @Pattern(regexp = "^(#[0-9A-Fa-f]{6})?$", message = "Cor inválida. Use o formato #RRGGBB.")
          String colorHex,
      GoalStatus status) {
    @Override
    public String toString() {
      return "GoalPatch[REDACTED]";
    }
  }

  /**
   * Aporte (valor positivo) ou resgate (negativo). A conta é obrigatória, mas validada no serviço
   * para que um aplicativo antigo, que não a envia, receba a mensagem pedindo a atualização. A data
   * é opcional e, se vier, precisa ser hoje; campos antigos ({@code transferAccountId}) são
   * ignorados.
   */
  public record GoalContributionInput(
      @NotNull(message = "Informe o valor.")
          @Digits(integer = 17, fraction = 2, message = "Valor inválido.")
          BigDecimal amount,
      Long accountId,
      LocalDate contributionDate,
      @NoNul @Size(max = 120, message = "A observação deve ter no máximo 120 caracteres.")
          String note) {
    @Override
    public String toString() {
      return "GoalContributionInput[REDACTED]";
    }
  }

  public record GoalResponse(
      long id,
      String name,
      BigDecimal targetAmount,
      BigDecimal currentAmount,
      BigDecimal remainingAmount,
      double progressPercent,
      LocalDate targetDate,
      AccountIcon icon,
      String colorHex,
      GoalStatus status,
      Integer monthsRemaining,
      BigDecimal suggestedMonthlyContribution,
      GoalPaceStatus paceStatus,
      BigDecimal externalAmount,
      long version,
      Instant createdAt) {
    @Override
    public String toString() {
      return "GoalResponse[REDACTED]";
    }
  }

  public record GoalsSummaryResponse(
      int activeCount,
      BigDecimal totalTarget,
      BigDecimal totalSaved,
      BigDecimal totalRemaining,
      double overallProgressPercent,
      List<GoalResponse> items) {
    @Override
    public String toString() {
      return "GoalsSummaryResponse[REDACTED]";
    }
  }

  public record GoalContributionResponse(
      long id,
      long goalId,
      BigDecimal amount,
      LocalDate contributionDate,
      String note,
      Long accountId,
      String accountName,
      GoalFunding funding,
      GoalContributionOrigin origin,
      Instant createdAt) {
    @Override
    public String toString() {
      return "GoalContributionResponse[REDACTED]";
    }
  }

  public record DashboardGoalItem(
      long id,
      String name,
      AccountIcon icon,
      String colorHex,
      BigDecimal targetAmount,
      BigDecimal currentAmount,
      double progressPercent,
      LocalDate targetDate,
      GoalPaceStatus paceStatus) {
    @Override
    public String toString() {
      return "DashboardGoalItem[REDACTED]";
    }
  }

  public record DashboardGoalsSummary(
      int activeCount,
      BigDecimal totalTarget,
      BigDecimal totalSaved,
      double overallProgressPercent,
      List<DashboardGoalItem> topGoals) {
    @Override
    public String toString() {
      return "DashboardGoalsSummary[REDACTED]";
    }
  }
}
