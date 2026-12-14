package com.jvtech.gefinc.dashboard;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.YearMonth;
import org.junit.jupiter.api.Test;

class DashboardAnalyticsTest {

  @Test
  void deltaPercentCalculaVariacaoPositivaNegativaEProtegeZero() {
    assertThat(DashboardService.deltaPercent(new BigDecimal("1120.00"), new BigDecimal("1000.00")))
        .isEqualTo(12.0);
    assertThat(DashboardService.deltaPercent(new BigDecimal("920.00"), new BigDecimal("1000.00")))
        .isEqualTo(-8.0);
    assertThat(DashboardService.deltaPercent(new BigDecimal("500.00"), BigDecimal.ZERO)).isNull();
    assertThat(DashboardService.deltaPercent(BigDecimal.ZERO, BigDecimal.ZERO)).isNull();
  }

  @Test
  void ratioPercentCalculaComprometimentoETaxaDePoupancaEProtegeDivisaoPorZero() {
    assertThat(DashboardService.ratioPercent(new BigDecimal("3500.00"), new BigDecimal("5000.00")))
        .isEqualTo(70.0);
    assertThat(DashboardService.ratioPercent(new BigDecimal("-500.00"), new BigDecimal("2000.00")))
        .isEqualTo(-25.0);
    assertThat(DashboardService.ratioPercent(new BigDecimal("1000.00"), BigDecimal.ZERO)).isNull();
  }

  @Test
  void toStringDosNovosRecordsNuncaExpoeValores() {
    var comp =
        new DashboardService.Comparison(
            BigDecimal.TEN, BigDecimal.ONE, 10.0, -5.0, BigDecimal.TEN, BigDecimal.ONE);
    var commit =
        new DashboardService.IncomeCommitment(
            BigDecimal.TEN,
            BigDecimal.ONE,
            BigDecimal.ZERO,
            BigDecimal.TEN,
            BigDecimal.ONE,
            50.0,
            20.0);
    var pt =
        new DashboardService.HistoryPoint(
            YearMonth.of(2026, 11), BigDecimal.TEN, BigDecimal.ONE, BigDecimal.valueOf(9), 90.0);

    assertThat(comp.toString()).isEqualTo("Comparison[REDACTED]");
    assertThat(commit.toString()).isEqualTo("IncomeCommitment[REDACTED]");
    assertThat(pt.toString()).isEqualTo("HistoryPoint[REDACTED]");
  }
}
