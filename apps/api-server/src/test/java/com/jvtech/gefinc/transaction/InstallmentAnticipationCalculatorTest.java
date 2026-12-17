package com.jvtech.gefinc.transaction;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

class InstallmentAnticipationCalculatorTest {

  private static List<BigDecimal> money(String... values) {
    return List.of(values).stream().map(BigDecimal::new).toList();
  }

  @Test
  void descontoZeroPreservaTodosOsValores() {
    List<BigDecimal> result =
        InstallmentAnticipationCalculator.applyDiscount(
            money("100.00", "100.00", "100.00"), new BigDecimal("0.00"));

    assertThat(result).containsExactlyElementsOf(money("100.00", "100.00", "100.00"));
  }

  @Test
  void descontoNuloEquivaleAZero() {
    List<BigDecimal> result =
        InstallmentAnticipationCalculator.applyDiscount(money("50.00", "50.00"), null);

    assertThat(result).containsExactlyElementsOf(money("50.00", "50.00"));
  }

  @Test
  void descontoExatoDivididoIgualmente() {
    List<BigDecimal> result =
        InstallmentAnticipationCalculator.applyDiscount(
            money("100.00", "100.00", "100.00"), new BigDecimal("30.00"));

    assertThat(result).containsExactlyElementsOf(money("90.00", "90.00", "90.00"));
  }

  @Test
  void descontoComResiduoAplicaRestoNaPrimeiraParcelaESomaEExata() {
    // 10.00 de desconto em 3 parcelas de 100.00 -> base 3.33 cada, resto 0.01 na primeira -> 3.34,
    // 3.33, 3.33
    List<BigDecimal> result =
        InstallmentAnticipationCalculator.applyDiscount(
            money("100.00", "100.00", "100.00"), new BigDecimal("10.00"));

    assertThat(result).containsExactlyElementsOf(money("96.66", "96.67", "96.67"));
    BigDecimal sum = result.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
    assertThat(sum).isEqualByComparingTo("290.00");
  }

  @Test
  void descontoProporcionalEmParcelasDeValoresDiferentes() {
    // 33.34 + 33.33 + 33.33 = 100.00; desconto 10.00
    // disc[0] = floor(1000 * 3334 / 10000) = 333
    // disc[1] = floor(1000 * 3333 / 10000) = 333
    // disc[2] = floor(1000 * 3333 / 10000) = 333
    // resto = 1 -> disc[0] = 334 -> new = 30.00, 30.00, 30.00
    List<BigDecimal> result =
        InstallmentAnticipationCalculator.applyDiscount(
            money("33.34", "33.33", "33.33"), new BigDecimal("10.00"));

    assertThat(result).containsExactlyElementsOf(money("30.00", "30.00", "30.00"));
  }

  @Test
  void descontoMaximoDeixaUmCentavoEmCadaParcela() {
    List<BigDecimal> result =
        InstallmentAnticipationCalculator.applyDiscount(
            money("10.00", "20.00", "30.00"), new BigDecimal("59.97"));

    assertThat(result).containsExactlyElementsOf(money("0.01", "0.01", "0.01"));
  }

  @Test
  void primeiraParcelaPequenaNaoCaiAbaixoDeUmCentavoERedistribuiDeficit() {
    // orig = [0.01, 1.00, 1.00] (total 2.01 = 201 cents), discount = 1.00 (100 cents)
    // disc = [0, 49, 49], remainder = 2 -> disc[0] ficaria 2 (new = -1)
    // piso = 0.01 na primeira, deficit = 2 centavos descontados da segunda
    List<BigDecimal> result =
        InstallmentAnticipationCalculator.applyDiscount(
            money("0.01", "1.00", "1.00"), new BigDecimal("1.00"));

    assertThat(result).containsExactlyElementsOf(money("0.01", "0.49", "0.51"));
    BigDecimal sum = result.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
    assertThat(sum).isEqualByComparingTo("1.01");
  }

  @Test
  void recusaListaVaziaDescontoNegativoOuDescontoExcessivo() {
    assertThatThrownBy(
            () -> InstallmentAnticipationCalculator.applyDiscount(List.of(), BigDecimal.ZERO))
        .isInstanceOf(IllegalArgumentException.class);

    assertThatThrownBy(
            () ->
                InstallmentAnticipationCalculator.applyDiscount(
                    money("10.00"), new BigDecimal("-0.01")))
        .isInstanceOf(IllegalArgumentException.class);

    // 10.00 + 10.00 = 20.00, max desconto = 19.98
    assertThatThrownBy(
            () ->
                InstallmentAnticipationCalculator.applyDiscount(
                    money("10.00", "10.00"), new BigDecimal("19.99")))
        .isInstanceOf(IllegalArgumentException.class);

    assertThatThrownBy(
            () ->
                InstallmentAnticipationCalculator.applyDiscount(
                    money("10.00", "10.00"), new BigDecimal("20.00")))
        .isInstanceOf(IllegalArgumentException.class);
  }
}
