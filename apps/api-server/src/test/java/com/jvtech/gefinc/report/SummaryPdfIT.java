package com.jvtech.gefinc.report;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;

class SummaryPdfIT extends IntegrationTestBase {

  private TestUser ana;
  private ReportScenario s;

  @BeforeEach
  void init() throws Exception {
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    s = ReportScenario.create(mockMvc, objectMapper, ana).populate();
  }

  @Test
  void geraPdfComAssinaturaHeadersEFonteEmbutida() throws Exception {
    var response =
        s.api
            .call(ana, HttpMethod.GET, "/reports/summary.pdf?month=2026-11", null)
            .andExpect(status().isOk())
            .andExpect(
                header()
                    .string(
                        HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"gefinc-relatorio-2026-11.pdf\""))
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
            .andExpect(matchesContract())
            .andReturn()
            .getResponse();

    assertThat(response.getContentType()).isEqualTo("application/pdf");
    byte[] pdf = response.getContentAsByteArray();
    assertThat(new String(pdf, 0, 5, StandardCharsets.ISO_8859_1)).isEqualTo("%PDF-");
    assertThat(new String(pdf, StandardCharsets.ISO_8859_1))
        .containsIgnoringWhitespaces("DejaVuSans");
  }

  @Test
  void relatorioMensalTrazCapaCategoriasFaturasTransferenciasEListagemComAcentos()
      throws Exception {
    String text = ReportScenario.pdfText(s.download("/reports/summary.pdf?month=2026-11"));

    assertThat(text)
        .containsIgnoringWhitespaces("Relatório mensal", "novembro de 2026", "Gerado em 10/11/2026")
        .containsIgnoringWhitespaces("Titular: Todos")
        .containsIgnoringWhitespaces("Taxa de poupança")
        .containsIgnoringWhitespaces(
            "Despesas por categoria", "Receitas por categoria", "Alimentação")
        .containsIgnoringWhitespaces("Faturas de cartão", "Nubank")
        .containsIgnoringWhitespaces("Transferências", "Pró-labore")
        .containsIgnoringWhitespaces(
            "Lançamentos", "Feira de maçãs", "Supermercado", "Hortifruti", "Notebook")
        .doesNotContain("Recorte filtrado");
  }

  @Test
  void rateioCujaCategoriaDoGrupoMudouFicaForaDoRecorteSemQuebrarORelatorio() throws Exception {
    Map<String, Object> course =
        s.api.groupBody("INSTALLMENT", "Curso", "200.00", s.card, s.food, "2026-10-20", null);
    course.put("totalInstallments", 2);
    course.put(
        "splits",
        List.of(
            Map.of("categoryId", s.food, "amount", "50.00"),
            Map.of("categoryId", s.shopping, "amount", "150.00")));
    long group = s.api.createGroup(ana, course).get("id").asLong();
    // A troca no grupo muda a categoria da ocorrência, mas não mexe nas fatias.
    s.api
        .call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + group + "/amount-changes",
            Map.of("fromMonth", "2026-11", "categoryId", s.health))
        .andExpect(status().isOk());

    String text =
        ReportScenario.pdfText(
            s.download("/reports/summary.pdf?month=2026-11&categoryId=" + s.health));

    assertThat(text).containsIgnoringWhitespaces("Categoria: Saúde").doesNotContain("Curso");
  }

  @Test
  void relatorioAnualTrazEvolucaoMensal() throws Exception {
    s.api
        .call(ana, HttpMethod.GET, "/reports/summary.pdf?year=2026", null)
        .andExpect(status().isOk())
        .andExpect(
            header()
                .string(
                    HttpHeaders.CONTENT_DISPOSITION,
                    "attachment; filename=\"gefinc-relatorio-2026.pdf\""));

    String text = ReportScenario.pdfText(s.download("/reports/summary.pdf?year=2026"));

    assertThat(text)
        .containsIgnoringWhitespaces(
            "Relatório anual", "2026", "Evolução mensal", "novembro", "outubro")
        .containsIgnoringWhitespaces("Faturas de cartão", "Feira de maçãs");
  }

  @Test
  void comContaCategoriaOuTagOPdfEhRecorteFiltradoSemSaldoNemFaturas() throws Exception {
    for (String filter : List.of("accountId=" + s.pf, "categoryId=" + s.food, "tagIds=" + s.tag)) {
      String text =
          ReportScenario.pdfText(s.download("/reports/summary.pdf?month=2026-11&" + filter));

      assertThat(text)
          .as(filter)
          .containsIgnoringWhitespaces("Recorte filtrado", "Supermercado")
          .doesNotContain("Saldo em")
          .doesNotContain("Faturas de cartão")
          .doesNotContain("Serviço PJ");
    }
    String food =
        ReportScenario.pdfText(
            s.download("/reports/summary.pdf?month=2026-11&categoryId=" + s.food));
    assertThat(food)
        .containsIgnoringWhitespaces("Categoria: Alimentação", "Despesas R$ 120,00")
        .doesNotContain("Limpeza")
        .doesNotContain("Transferências");
  }

  @Test
  void filtradoPorCategoriaMostraSoAParteDoRateioEASomaDaColunaFechaComOTotal() throws Exception {
    String text =
        ReportScenario.pdfText(
            s.download("/reports/summary.pdf?month=2026-11&categoryId=" + s.food));

    assertThat(text)
        .containsIgnoringWhitespaces("Despesas R$ 120,00", "-R$ 40,00", "parte de R$ 150,00")
        .contains("Hortifruti")
        .doesNotContain("-R$ 150,00");
    assertThat(expensesInDetail(text)).isEqualByComparingTo("120.00");
  }

  @Test
  void semFiltroDeCategoriaORateioMostraOValorInteiro() throws Exception {
    for (String filter : List.of("", "&accountId=" + s.pf, "&tagIds=" + s.tag)) {
      String text =
          ReportScenario.pdfText(s.download("/reports/summary.pdf?month=2026-11" + filter));

      assertThat(text)
          .as(filter)
          .containsIgnoringWhitespaces("-R$ 150,00", "-R$ 40,00", "-R$ 110,00")
          .doesNotContain("parte de");
    }
  }

  /** Soma da coluna "Valor" da listagem de lançamentos (despesas saem com sinal). */
  private static BigDecimal expensesInDetail(String text) {
    String detail = text.substring(text.indexOf("Vencimento Descrição"));
    Matcher amounts = Pattern.compile("-R\\$ ?([\\d.]+,\\d{2})").matcher(detail);
    BigDecimal sum = BigDecimal.ZERO;
    while (amounts.find()) {
      sum = sum.add(new BigDecimal(amounts.group(1).replace(".", "").replace(',', '.')));
    }
    return sum;
  }

  @Test
  void periodoVazioMostraAvisoETaxaDePoupancaSemValor() throws Exception {
    String text = ReportScenario.pdfText(s.download("/reports/summary.pdf?month=2025-03"));

    assertThat(text)
        .containsIgnoringWhitespaces(
            "Nenhum lançamento no período.", "Receitas R$ 0,00", "Taxa de poupança -");
  }

  @Test
  void emojiECaracteresForaDaFonteNaoQuebramAGeracao() throws Exception {
    s.api.createGroup(
        ana,
        s.api.variableBody(
            "Festa 🎉 中文 " + "muito longa ".repeat(8),
            "12.00",
            s.pf,
            s.food,
            "2026-11-10",
            "2026-11-10"));

    String text = ReportScenario.pdfText(s.download("/reports/summary.pdf?month=2026-11"));

    assertThat(text).containsIgnoringWhitespaces("Festa", "muito longa");
  }

  @Test
  void muitosLancamentosPaginamComCabecalhoRepetidoENumeroDaPagina() throws Exception {
    for (int i = 0; i < 90; i++) {
      s.api.createGroup(
          ana, s.api.variableBody("Item " + i, "1.00", s.pf, s.food, "2026-11-10", "2026-11-10"));
    }

    byte[] pdf = s.download("/reports/summary.pdf?month=2026-11");

    assertThat(ReportScenario.pdfPages(pdf)).isGreaterThan(1);
    String text = ReportScenario.pdfText(pdf);
    assertThat(text)
        .containsIgnoringWhitespaces(
            "Página 1", "Página 2", "Item 0 Alimentação", "Item 89 Alimentação");
    assertThat(text.split("Vencimento Descrição", -1).length - 1).isGreaterThan(1);
  }

  @Test
  void periodoInvalidoResponde400() throws Exception {
    for (String query :
        List.of("", "month=2026-11&year=2026", "year=1800", "year=2300", "month=0001-01")) {
      s.api
          .call(ana, HttpMethod.GET, "/reports/summary.pdf?" + query, null)
          .andExpect(status().isBadRequest());
    }
  }

  @Test
  void acimaDe5000LancamentosPedeParaRefinar() throws Exception {
    Long groupId =
        jdbc.queryForObject("SELECT group_id FROM transactions WHERE amount = 80.00", Long.class);
    jdbc.update(
        "INSERT INTO transactions (user_id, group_id, account_id, category_id, installment_number,"
            + " amount, due_date, reference_month, status)"
            + " SELECT user_id, group_id, account_id, category_id, 1 + n, amount, due_date,"
            + " reference_month, status FROM transactions,"
            + " generate_series(1, 5000) n WHERE group_id = ?",
        groupId);

    s.api
        .call(ana, HttpMethod.GET, "/reports/summary.pdf?month=2026-11", null)
        .andExpect(status().isBadRequest());
    s.api
        .call(ana, HttpMethod.GET, "/reports/transactions.csv?month=2026-11", null)
        .andExpect(status().isOk());
  }
}
