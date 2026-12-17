package com.jvtech.gefinc.report;

import static org.assertj.core.api.Assertions.assertThat;

import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.report.ReportAggregator.CategoryTotal;
import com.jvtech.gefinc.report.ReportAggregator.Line;
import com.jvtech.gefinc.report.ReportAggregator.Slice;
import com.jvtech.gefinc.report.ReportAggregator.Totals;
import com.jvtech.gefinc.transaction.TransactionDtos.SplitResponse;
import com.jvtech.gefinc.transaction.TransactionStatus;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import org.junit.jupiter.api.Test;

class ReportAggregatorTest {

  private static final long FOOD = 1;
  private static final long CLEANING = 2;
  private static final long SALARY = 3;
  private static final LocalDate TODAY = LocalDate.of(2026, 11, 10);

  private static CategoryType kindOf(long categoryId) {
    return categoryId == SALARY ? CategoryType.INCOME : CategoryType.EXPENSE;
  }

  private static BigDecimal brl(String value) {
    return new BigDecimal(value);
  }

  private static List<SplitResponse> splits() {
    return List.of(
        new SplitResponse(10, FOOD, brl("33.34"), "Hortifruti"),
        new SplitResponse(11, CLEANING, brl("66.67"), null));
  }

  private static List<Slice> slices(long categoryId, String amount, Long filter) {
    return ReportAggregator.slices(
        categoryId, brl(amount), null, filter, ReportAggregatorTest::kindOf);
  }

  private static Line line(TransactionStatus status, String due, List<Slice> slices) {
    return new Line(status, LocalDate.parse(due), null, false, true, slices);
  }

  @Test
  void lancamentoDivididoViraUmaFatiaPorCategoriaSemSomarOTotalJunto() {
    List<Slice> result =
        ReportAggregator.slices(
            CLEANING, brl("100.01"), splits(), null, ReportAggregatorTest::kindOf);

    assertThat(result).extracting(Slice::categoryId).containsExactly(FOOD, CLEANING);
    assertThat(result).extracting(Slice::amount).containsExactly(brl("33.34"), brl("66.67"));
    assertThat(result).extracting(Slice::note).containsExactly("Hortifruti", null);
  }

  @Test
  void filtroDeCategoriaContaSoAsFatiasDela() {
    List<Slice> result =
        ReportAggregator.slices(
            CLEANING, brl("100.01"), splits(), FOOD, ReportAggregatorTest::kindOf);

    assertThat(result).extracting(Slice::amount).containsExactly(brl("33.34"));
  }

  @Test
  void semDivisaoAUnicaFatiaEhOValorDaOcorrencia() {
    assertThat(slices(FOOD, "33.59", null))
        .containsExactly(new Slice(FOOD, CategoryType.EXPENSE, brl("33.59"), null));
    assertThat(slices(FOOD, "33.59", CLEANING)).isEmpty();
  }

  @Test
  void resumoPorCategoriaSomaCentavosContaItensECalculaOPercentualPorNatureza() {
    List<Line> lines =
        List.of(
            line(TransactionStatus.PAID, "2026-11-01", slices(FOOD, "33.59", null)),
            line(TransactionStatus.PENDING, "2026-12-01", slices(FOOD, "33.57", null)),
            line(TransactionStatus.PAID, "2026-11-02", slices(CLEANING, "32.84", null)),
            line(TransactionStatus.PAID, "2026-11-05", slices(SALARY, "1000.00", null)));

    assertThat(ReportAggregator.byCategory(lines))
        .containsExactly(
            new CategoryTotal(CategoryType.INCOME, SALARY, brl("1000.00"), 1, brl("100.0")),
            new CategoryTotal(CategoryType.EXPENSE, FOOD, brl("67.16"), 2, brl("67.2")),
            new CategoryTotal(CategoryType.EXPENSE, CLEANING, brl("32.84"), 1, brl("32.8")));
  }

  @Test
  void receitaForaDeContaComSaldoNaoEntraNosTotais() {
    Line legacy =
        new Line(
            TransactionStatus.PAID, TODAY, TODAY, false, false, slices(SALARY, "500.00", null));

    assertThat(ReportAggregator.byCategory(List.of(legacy))).isEmpty();
    assertThat(ReportAggregator.totals(List.of(legacy), TODAY).income()).isEqualByComparingTo("0");
  }

  @Test
  void totaisSeparamPagoQuitadoPelaFaturaAVencerAtrasadoERecebido() {
    List<Line> lines =
        List.of(
            line(TransactionStatus.PAID, "2026-11-01", slices(FOOD, "10.00", null)),
            new Line(
                TransactionStatus.PAID, TODAY, TODAY, true, false, slices(FOOD, "20.00", null)),
            line(TransactionStatus.PENDING, "2026-11-10", slices(FOOD, "30.00", null)),
            line(TransactionStatus.PENDING, "2026-11-09", slices(FOOD, "40.00", null)),
            new Line(
                TransactionStatus.PAID, TODAY, TODAY, false, true, slices(SALARY, "1000.00", null)),
            new Line(
                TransactionStatus.PENDING,
                TODAY.plusDays(5),
                null,
                false,
                true,
                slices(SALARY, "200.00", null)));

    Totals totals = ReportAggregator.totals(lines, TODAY);

    assertThat(totals.expense()).isEqualByComparingTo("100.00");
    assertThat(totals.paid()).isEqualByComparingTo("10.00");
    assertThat(totals.settledByInvoice()).isEqualByComparingTo("20.00");
    assertThat(totals.toDue()).isEqualByComparingTo("30.00");
    assertThat(totals.overdue()).isEqualByComparingTo("40.00");
    assertThat(totals.income()).isEqualByComparingTo("1200.00");
    assertThat(totals.received()).isEqualByComparingTo("1000.00");
    assertThat(totals.expense().scale()).isEqualTo(2);
  }

  @Test
  void evolucaoMensalAgrupaPeloMesDoVencimentoEmOrdem() {
    List<Line> lines =
        List.of(
            line(TransactionStatus.PENDING, "2026-12-01", slices(FOOD, "5.00", null)),
            line(TransactionStatus.PAID, "2026-11-01", slices(FOOD, "7.00", null)),
            line(TransactionStatus.PAID, "2026-11-02", slices(SALARY, "9.00", null)));

    assertThat(ReportAggregator.monthly(lines))
        .containsExactly(
            new ReportAggregator.MonthPoint(YearMonth.of(2026, 11), brl("9.00"), brl("7.00")),
            new ReportAggregator.MonthPoint(YearMonth.of(2026, 12), brl("0.00"), brl("5.00")));
  }
}
