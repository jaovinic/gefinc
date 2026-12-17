package com.jvtech.gefinc.report;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Os números do relatório precisam ser os mesmos do Dashboard, em Todos, PF e PJ. */
class ReportParityIT extends IntegrationTestBase {

  private static final List<String> HOLDERS = List.of("", "&holderType=PF", "&holderType=PJ");

  private TestUser ana;
  private ReportScenario s;

  @BeforeEach
  void init() throws Exception {
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    s = ReportScenario.create(mockMvc, objectMapper, ana).populate();
  }

  private static String brl(JsonNode money) {
    return ReportMoney.format(new BigDecimal(money.asText()));
  }

  @Test
  void pdfMensalTrazOsMesmosTotaisECategoriasDoDashboard() throws Exception {
    for (String holder : HOLDERS) {
      JsonNode dashboard = s.api.get(ana, "/dashboard?month=2026-11" + holder);

      String text =
          ReportScenario.pdfText(s.download("/reports/summary.pdf?month=2026-11" + holder));

      assertThat(text)
          .as(holder)
          .containsIgnoringWhitespaces(
              "Receitas " + brl(dashboard.get("totalIncome")),
              "Recebido " + brl(dashboard.get("totalReceived")),
              "Despesas " + brl(dashboard.get("totalMonth")),
              "Pago " + brl(dashboard.get("totalPaid")),
              "A vencer " + brl(dashboard.get("totalToDue")),
              "Atrasado " + brl(dashboard.get("overdueTotal")));
      for (String list : List.of("byCategory", "byIncomeCategory")) {
        for (JsonNode category : dashboard.get(list)) {
          assertThat(text)
              .as(holder + " " + list)
              .containsIgnoringWhitespaces(
                  category.get("name").asText() + " " + brl(category.get("amount")));
        }
      }
      JsonNode balances =
          s.api.get(ana, "/balances" + (holder.isEmpty() ? "" : "?" + holder.substring(1)));
      assertThat(text)
          .as(holder)
          .containsIgnoringWhitespaces("Saldo em 10/11/2026 " + brl(balances.get("total")));
    }
  }

  @Test
  void pdfAnualTrazAsSomasDoHistoricoDoDashboard() throws Exception {
    for (String holder : HOLDERS) {
      JsonNode history = s.api.get(ana, "/dashboard/history?months=12&until=2026-12" + holder);
      BigDecimal income = BigDecimal.ZERO;
      BigDecimal expense = BigDecimal.ZERO;
      for (JsonNode point : history) {
        income = income.add(new BigDecimal(point.get("income").asText()));
        expense = expense.add(new BigDecimal(point.get("expense").asText()));
      }

      String text = ReportScenario.pdfText(s.download("/reports/summary.pdf?year=2026" + holder));

      assertThat(text)
          .as(holder)
          .containsIgnoringWhitespaces(
              "Receitas " + ReportMoney.format(income), "Despesas " + ReportMoney.format(expense));
    }
  }

  @Test
  void somaDoCsvPorCategoriaEhIgualAoGraficoDoDashboard() throws Exception {
    for (String holder : HOLDERS) {
      JsonNode dashboard = s.api.get(ana, "/dashboard?month=2026-11" + holder);
      Map<String, BigDecimal> expected = new LinkedHashMap<>();
      for (JsonNode c : dashboard.get("byCategory")) {
        expected.put("Despesa|" + c.get("name").asText(), new BigDecimal(c.get("amount").asText()));
      }
      for (JsonNode c : dashboard.get("byIncomeCategory")) {
        expected.put("Receita|" + c.get("name").asText(), new BigDecimal(c.get("amount").asText()));
      }

      Map<String, BigDecimal> actual = new LinkedHashMap<>();
      for (List<String> row :
          ReportScenario.rows(s.download("/reports/categories.csv?month=2026-11" + holder), ';')) {
        actual.put(row.get(0) + "|" + row.get(1), new BigDecimal(row.get(2).replace(',', '.')));
      }

      assertThat(actual).as(holder).isEqualTo(expected);
    }
  }
}
