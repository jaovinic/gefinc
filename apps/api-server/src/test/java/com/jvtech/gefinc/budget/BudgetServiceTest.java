package com.jvtech.gefinc.budget;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import java.math.BigDecimal;
import java.time.Clock;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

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

  @Test
  void gravacaoConcorrenteDoMesmoOrcamentoViraConflito() {
    CategoryBudgetRepository budgets = mock(CategoryBudgetRepository.class);
    CategoryRepository categories = mock(CategoryRepository.class);
    Category category = mock(Category.class);
    when(category.getType()).thenReturn(CategoryType.EXPENSE);
    when(categories.findByIdAndUserId(2L, 1L)).thenReturn(Optional.of(category));
    when(budgets.findByUserIdAndCategoryIdAndReferenceMonthIsNull(1L, 2L))
        .thenReturn(Optional.empty());
    when(budgets.saveAndFlush(any())).thenThrow(new DataIntegrityViolationException("duplicado"));
    BudgetService service = new BudgetService(budgets, categories, Clock.systemUTC());

    assertThatThrownBy(() -> service.upsert(1L, 2L, new BigDecimal("10.00"), null, null))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.CONFLICT));
  }
}
