package com.jvtech.gefinc.budget;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class BudgetServiceTest {

  @Test
  void calculaStatusDeAcordoComFaixasDeConsumo() {
    assertThat(BudgetService.computeStatus(new BigDecimal("0.00"), new BigDecimal("1000.00")))
        .isEqualTo(BudgetStatus.OK);
    assertThat(BudgetService.computeStatus(new BigDecimal("799.99"), new BigDecimal("1000.00")))
        .isEqualTo(BudgetStatus.OK);
    assertThat(BudgetService.computeStatus(new BigDecimal("800.00"), new BigDecimal("1000.00")))
        .isEqualTo(BudgetStatus.WARNING);
    assertThat(BudgetService.computeStatus(new BigDecimal("999.99"), new BigDecimal("1000.00")))
        .isEqualTo(BudgetStatus.WARNING);
    assertThat(BudgetService.computeStatus(new BigDecimal("1000.00"), new BigDecimal("1000.00")))
        .isEqualTo(BudgetStatus.EXCEEDED);
    assertThat(BudgetService.computeStatus(new BigDecimal("1250.00"), new BigDecimal("1000.00")))
        .isEqualTo(BudgetStatus.EXCEEDED);
  }

  @Test
  void calculaPercentualSemArredondarParaCemQuandoAindaNaoEstourou() {
    assertThat(BudgetService.computeUsagePercent(new BigDecimal("0.00"), new BigDecimal("1000.00")))
        .isEqualTo(0.0);
    assertThat(
            BudgetService.computeUsagePercent(new BigDecimal("500.00"), new BigDecimal("1000.00")))
        .isEqualTo(50.0);
    assertThat(
            BudgetService.computeUsagePercent(new BigDecimal("999.99"), new BigDecimal("1000.00")))
        .isEqualTo(99.9);
    assertThat(
            BudgetService.computeUsagePercent(new BigDecimal("1000.00"), new BigDecimal("1000.00")))
        .isEqualTo(100.0);
    assertThat(
            BudgetService.computeUsagePercent(new BigDecimal("1500.00"), new BigDecimal("1000.00")))
        .isEqualTo(150.0);
    assertThat(BudgetService.computeUsagePercent(new BigDecimal("100.00"), BigDecimal.ZERO))
        .isEqualTo(0.0);
  }
}
