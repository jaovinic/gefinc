package com.jvtech.gefinc.dashboard;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.dashboard.CashflowService.Daily;
import com.jvtech.gefinc.dashboard.CashflowService.DailyMovement;
import com.jvtech.gefinc.dashboard.CashflowService.Month;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class CashflowServiceTest {

  @Test
  void acumulaSaldoProjetadoMesAMesPartindoDoSaldoAtual() {
    YearMonth nov = YearMonth.of(2026, 11);
    YearMonth dez = YearMonth.of(2026, 12);
    YearMonth jan = YearMonth.of(2027, 1);

    Map<String, BigDecimal> expected =
        Map.of(
            nov.atDay(1) + "|" + CategoryType.INCOME, new BigDecimal("5000.00"),
            nov.atDay(1) + "|" + CategoryType.EXPENSE, new BigDecimal("4200.00"),
            dez.atDay(1) + "|" + CategoryType.EXPENSE, new BigDecimal("2500.00"),
            jan.atDay(1) + "|" + CategoryType.INCOME, new BigDecimal("5000.00"));
    Map<YearMonth, DailyMovement> pending =
        Map.of(
            nov, income("300.00"), // parte do mês já liquidada no saldo atual
            dez, expense("2500.00"),
            jan, income("5000.00"));

    List<Month> result =
        CashflowService.accumulateMonths(
            nov, 3, nov, new BigDecimal("1000.00"), expected, pending, null);

    assertThat(result).hasSize(3);
    assertThat(result.get(0).openingBalance()).isEqualByComparingTo("1000.00");
    assertThat(result.get(0).projectedEndBalance()).isEqualByComparingTo("1300.00");
    assertThat(result.get(0).residual()).isEqualByComparingTo("800.00");

    assertThat(result.get(1).openingBalance()).isEqualByComparingTo("1300.00");
    assertThat(result.get(1).projectedEndBalance()).isEqualByComparingTo("-1200.00");

    assertThat(result.get(2).openingBalance()).isEqualByComparingTo("-1200.00");
    assertThat(result.get(2).projectedEndBalance()).isEqualByComparingTo("3800.00");
  }

  @Test
  void quandoConsultaComecaEmMesFuturoAcumulaMesesIntermediariosNoSaldoInicial() {
    YearMonth nov = YearMonth.of(2026, 11);
    YearMonth dez = YearMonth.of(2026, 12);
    YearMonth jan = YearMonth.of(2027, 1);

    Map<YearMonth, DailyMovement> pending =
        Map.of(nov, expense("400.00"), dez, income("200.00"), jan, expense("100.00"));

    List<Month> result =
        CashflowService.accumulateMonths(
            jan, 1, nov, new BigDecimal("1000.00"), Map.of(), pending, null);

    assertThat(result).hasSize(1);
    assertThat(result.get(0).openingBalance()).isEqualByComparingTo("800.00");
    assertThat(result.get(0).projectedEndBalance()).isEqualByComparingTo("700.00");
  }

  @Test
  void atrasadoEntraNoFechamentoDoMesAtualEPassadoMostraORealizado() {
    YearMonth out = YearMonth.of(2026, 10);
    YearMonth nov = YearMonth.of(2026, 11);
    YearMonth dez = YearMonth.of(2026, 12);
    Map<YearMonth, DailyMovement> pending = Map.of(out, expense("200.00"), nov, income("50.00"));
    BalanceService.Realized realized =
        new BalanceService.Realized(
            new BigDecimal("700.00"), Map.of(LocalDate.of(2026, 10, 5), income("100.00")));

    List<Month> result =
        CashflowService.accumulateMonths(
            out, 3, nov, new BigDecimal("1000.00"), Map.of(), pending, realized);

    assertThat(result.get(0).openingBalance()).isEqualByComparingTo("700.00");
    assertThat(result.get(0).projectedEndBalance()).isEqualByComparingTo("800.00");
    assertThat(result.get(1).month()).isEqualTo(nov);
    assertThat(result.get(1).openingBalance()).isEqualByComparingTo("1000.00");
    assertThat(result.get(1).projectedEndBalance()).isEqualByComparingTo("850.00");
    assertThat(result.get(2).month()).isEqualTo(dez);
    assertThat(result.get(2).openingBalance()).isEqualByComparingTo("850.00");
    assertThat(result.get(2).projectedEndBalance()).isEqualByComparingTo("850.00");
  }

  private static DailyMovement income(String amount) {
    return new DailyMovement(new BigDecimal(amount), BigDecimal.ZERO);
  }

  private static DailyMovement expense(String amount) {
    return new DailyMovement(BigDecimal.ZERO, new BigDecimal(amount));
  }

  @Test
  void curvaDiariaIdentificaValeDeCaixaAntesDoSalario() {
    YearMonth nov = YearMonth.of(2026, 11);
    Map<LocalDate, DailyMovement> movements =
        Map.of(
            LocalDate.of(2026, 11, 12),
            new DailyMovement(BigDecimal.ZERO, new BigDecimal("1200.00")),
            LocalDate.of(2026, 11, 15),
            new DailyMovement(new BigDecimal("3000.00"), BigDecimal.ZERO));

    Daily daily =
        CashflowService.buildDaily(
            nov,
            LocalDate.of(2026, 11, 10),
            LocalDate.of(2026, 11, 16),
            new BigDecimal("1000.00"),
            movements);

    assertThat(daily.openingBalance()).isEqualByComparingTo("1000.00");
    assertThat(daily.lowestBalance()).isEqualByComparingTo("-200.00");
    assertThat(daily.lowestBalanceDate()).isEqualTo(LocalDate.of(2026, 11, 12));
    assertThat(daily.days()).hasSize(7);
    assertThat(daily.days().get(2).projectedBalance()).isEqualByComparingTo("-200.00");
    assertThat(daily.days().get(5).projectedBalance()).isEqualByComparingTo("2800.00");
    assertThat(daily.days().get(6).projectedBalance()).isEqualByComparingTo("2800.00");
  }

  @Test
  void toStringDosRecordsNuncaExpõeValores() {
    Month month =
        new Month(
            YearMonth.of(2026, 11),
            BigDecimal.TEN,
            BigDecimal.ONE,
            BigDecimal.valueOf(9),
            BigDecimal.TEN,
            BigDecimal.valueOf(19),
            BigDecimal.ONE,
            BigDecimal.ZERO);
    Daily daily =
        CashflowService.buildDaily(
            YearMonth.of(2026, 11),
            LocalDate.of(2026, 11, 1),
            LocalDate.of(2026, 11, 1),
            BigDecimal.TEN,
            Map.of());

    assertThat(month.toString()).isEqualTo("Month[REDACTED]");
    assertThat(daily.toString()).isEqualTo("Daily[REDACTED]");
    assertThat(daily.days().get(0).toString()).isEqualTo("Day[REDACTED]");
  }
}
