package com.jvtech.gefinc.transaction;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

class TransactionSplitCalculatorTest {

  @Test
  void allocateProportionallyDistributesExactRatios() {
    List<BigDecimal> result =
        TransactionSplitCalculator.allocateProportionally(
            List.of(new BigDecimal("60.00"), new BigDecimal("40.00")), new BigDecimal("50.00"));

    assertThat(result).containsExactly(new BigDecimal("30.00"), new BigDecimal("20.00"));
  }

  @Test
  void allocateProportionallyPutsRemainderCentsInFirstSliceDeterministically() {
    List<BigDecimal> result =
        TransactionSplitCalculator.allocateProportionally(
            List.of(new BigDecimal("60.00"), new BigDecimal("40.00")), new BigDecimal("33.34"));

    assertThat(result).containsExactly(new BigDecimal("20.01"), new BigDecimal("13.33"));
    assertThat(sum(result)).isEqualByComparingTo("33.34");
  }

  @Test
  void allocateProportionallyPreservesMinimumOneCentPerSlice() {
    List<BigDecimal> result =
        TransactionSplitCalculator.allocateProportionally(
            List.of(new BigDecimal("99.99"), new BigDecimal("0.01")), new BigDecimal("1.00"));

    assertThat(result).containsExactly(new BigDecimal("0.99"), new BigDecimal("0.01"));
    assertThat(sum(result)).isEqualByComparingTo("1.00");
  }

  @Test
  void allocateProportionallyRejectsTargetBelowMinimumForSliceCount() {
    assertThatThrownBy(
            () ->
                TransactionSplitCalculator.allocateProportionally(
                    List.of(
                        new BigDecimal("10.00"), new BigDecimal("10.00"), new BigDecimal("10.00")),
                    new BigDecimal("0.02")))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void allocateProportionallyRejectsFewerThanTwoSlices() {
    assertThatThrownBy(
            () ->
                TransactionSplitCalculator.allocateProportionally(
                    List.of(new BigDecimal("10.00")), new BigDecimal("10.00")))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void distributeAcrossInstallmentsMatchesEveryInstallmentAmount() {
    List<BigDecimal> totalSplits = List.of(new BigDecimal("60.00"), new BigDecimal("40.00"));
    List<BigDecimal> installments =
        List.of(new BigDecimal("33.34"), new BigDecimal("33.33"), new BigDecimal("33.33"));

    List<List<BigDecimal>> distributed =
        TransactionSplitCalculator.distributeAcrossInstallments(totalSplits, installments);

    assertThat(distributed).hasSize(3);
    assertThat(distributed.get(0))
        .containsExactly(new BigDecimal("20.01"), new BigDecimal("13.33"));
    assertThat(distributed.get(1))
        .containsExactly(new BigDecimal("20.00"), new BigDecimal("13.33"));
    assertThat(distributed.get(2))
        .containsExactly(new BigDecimal("20.00"), new BigDecimal("13.33"));
    for (int i = 0; i < installments.size(); i++) {
      assertThat(sum(distributed.get(i))).isEqualByComparingTo(installments.get(i));
    }
  }

  @Test
  void rescaleForDiscountedInstallmentMatchesNewAmount() {
    List<BigDecimal> originalSplits = List.of(new BigDecimal("20.00"), new BigDecimal("13.33"));
    List<BigDecimal> rescaled =
        TransactionSplitCalculator.allocateProportionally(originalSplits, new BigDecimal("30.00"));

    assertThat(rescaled).containsExactly(new BigDecimal("18.01"), new BigDecimal("11.99"));
    assertThat(sum(rescaled)).isEqualByComparingTo("30.00");
  }

  @Test
  void primaryCategoryIdSelectsLargestSliceAndFirstOnTie() {
    long winner =
        TransactionSplitCalculator.primaryCategoryId(
            List.of(
                new TransactionSplitCalculator.SliceCategory(10L, new BigDecimal("30.00")),
                new TransactionSplitCalculator.SliceCategory(20L, new BigDecimal("70.00"))));
    assertThat(winner).isEqualTo(20L);

    long tieWinner =
        TransactionSplitCalculator.primaryCategoryId(
            List.of(
                new TransactionSplitCalculator.SliceCategory(10L, new BigDecimal("50.00")),
                new TransactionSplitCalculator.SliceCategory(20L, new BigDecimal("50.00"))));
    assertThat(tieWinner).isEqualTo(10L);
  }

  private static BigDecimal sum(List<BigDecimal> values) {
    return values.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
  }
}
