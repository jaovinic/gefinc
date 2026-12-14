package com.jvtech.gefinc.dashboard;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

class HolderTypeFilterIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private long checkingPf;
  private long checkingPj;
  private long cardPf;
  private long cardPj;
  private long salary;
  private long food;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-10T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana.pj@example.com");

    checkingPf = checking(ana, "Itaú PF", "PF", "1000.00");
    checkingPj = checking(ana, "Cora PJ", "PJ", "5000.00");
    cardPf = api.cardOn(ana, "Nubank PF", 10, 17, checkingPf).get("id").asLong();
    cardPj = api.cardOn(ana, "Cora Card PJ", 10, 17, checkingPj).get("id").asLong();
    salary = api.category(ana, "Salário");
    food = api.category(ana, "Alimentação");
  }

  private long checking(TestUser user, String name, String holderType, String opening)
      throws Exception {
    Map<String, Object> body = new HashMap<>();
    body.put("name", name);
    body.put("type", "CHECKING");
    body.put("holderType", holderType);
    body.put("openingBalance", opening);
    return api.postAccount(user, body).get("id").asLong();
  }

  @Test
  void isolaSaldosPainelFluxoELancamentosEntrePfEPjEExibeTransferenciasInterTitular()
      throws Exception {
    // Receita futura PF (+2000 em nov/15) e despesa PF no cartão PF (300 na fatura nov/17).
    api.createGroup(
        ana,
        api.variableBody("Freela PF", "2000.00", checkingPf, salary, "2026-11-01", "2026-11-15"));
    api.createGroup(
        ana, api.variableBody("Mercado PF", "300.00", cardPf, food, "2026-11-02", null));

    // Receita futura PJ (+8000 em nov/14) e despesa PJ na conta PJ (1500 em nov/12) + cartão PJ
    // (400).
    api.createGroup(
        ana,
        api.variableBody(
            "Faturamento PJ", "8000.00", checkingPj, salary, "2026-11-01", "2026-11-14"));
    api.createGroup(
        ana,
        api.variableBody("Servidor PJ", "1500.00", checkingPj, food, "2026-11-01", "2026-11-12"));
    api.createGroup(ana, api.variableBody("Ads PJ", "400.00", cardPj, food, "2026-11-03", null));

    // Transferência inter-titular já realizada (nov/08): PJ -> PF R$ 2500 (pró-labore).
    api.call(
            ana,
            HttpMethod.POST,
            "/transfers",
            Map.of(
                "fromAccountId", checkingPj,
                "toAccountId", checkingPf,
                "amount", "2500.00",
                "transferDate", "2026-11-08",
                "description", "Pró-labore"))
        .andExpect(status().isCreated());
    // Aporte PF -> PJ em nov/09: R$ 500.
    api.call(
            ana,
            HttpMethod.POST,
            "/transfers",
            Map.of(
                "fromAccountId", checkingPf,
                "toAccountId", checkingPj,
                "amount", "500.00",
                "transferDate", "2026-11-09",
                "description", "Aporte"))
        .andExpect(status().isCreated());

    // Saldos reais hoje:
    // PF = 1000 + 2500 - 500 = 3000.00
    // PJ = 5000 - 2500 + 500 = 3000.00
    // Total = 6000.00
    api.call(ana, HttpMethod.GET, "/balances?holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.total").value("3000.00"))
        .andExpect(jsonPath("$.accounts.length()").value(1))
        .andExpect(jsonPath("$.accounts[0].name").value("Itaú PF"));

    api.call(ana, HttpMethod.GET, "/balances?holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.total").value("3000.00"))
        .andExpect(jsonPath("$.accounts.length()").value(1))
        .andExpect(jsonPath("$.accounts[0].name").value("Cora PJ"));

    // Dashboard Todos: sem interHolderTransfers.
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalIncome").value("10000.00"))
        .andExpect(jsonPath("$.totalMonth").value("2200.00"))
        .andExpect(jsonPath("$.byCard.length()").value(2))
        .andExpect(jsonPath("$.interHolderTransfers").doesNotExist());

    // Dashboard PF: só receitas/despesas/cartão PF + resumo inter-titular (inflow 2500, outflow
    // 500, net +2000).
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalIncome").value("2000.00"))
        .andExpect(jsonPath("$.totalMonth").value("300.00"))
        .andExpect(jsonPath("$.byCard.length()").value(1))
        .andExpect(jsonPath("$.byCard[0].name").value("Nubank PF"))
        .andExpect(jsonPath("$.interHolderTransfers.inflow").value("2500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.outflow").value("500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.net").value("2000.00"));

    // Dashboard PJ: só receitas/despesas/cartão PJ + resumo inter-titular (inflow 500, outflow
    // 2500, net -2000).
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11&holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalIncome").value("8000.00"))
        .andExpect(jsonPath("$.totalMonth").value("1900.00"))
        .andExpect(jsonPath("$.byCard.length()").value(1))
        .andExpect(jsonPath("$.byCard[0].name").value("Cora Card PJ"))
        .andExpect(jsonPath("$.interHolderTransfers.inflow").value("500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.outflow").value("2500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.net").value("-2000.00"));

    // Cashflow PF: saldo inicial 3000 + 2000 - 300 = 4700.
    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-11&months=1&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$[0].expectedIncome").value("2000.00"))
        .andExpect(jsonPath("$[0].expectedExpense").value("300.00"))
        .andExpect(jsonPath("$[0].openingBalance").value("3000.00"))
        .andExpect(jsonPath("$[0].projectedEndBalance").value("4700.00"));

    // Cashflow diário PJ: saldo inicial 3000, dia 12 (-1500 -> 1500), dia 14 (+8000 -> 9500), dia
    // 17 (-400 -> 9100).
    api.call(ana, HttpMethod.GET, "/cashflow/daily?month=2026-11&holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.openingBalance").value("3000.00"))
        .andExpect(jsonPath("$.lowestBalance").value("1500.00"))
        .andExpect(jsonPath("$.lowestBalanceDate").value("2026-11-12"));

    // Lançamentos filtrados por PF trazem os 2 itens PF (conta PF + cartão PF).
    api.call(ana, HttpMethod.GET, "/transactions?month=2026-11&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalElements").value(2));

    // Lançamentos filtrados por PJ trazem os 3 itens PJ (conta PJ + cartão PJ).
    api.call(ana, HttpMethod.GET, "/transactions?month=2026-11&holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalElements").value(3));
  }

  @Test
  void pfMaisPjEIgualATodosComDinheiroCrediarioECartaoSemVinculo() throws Exception {
    long cashPf = cash("Carteira", "PF", "100.00");
    long cashPj = cash("Caixa da loja", "PJ", "200.00");
    long crediarioPj =
        api.postAccount(
                ana, Map.of("name", "Fornecedor", "type", "STORE_CREDIT", "holderType", "PJ"))
            .get("id")
            .asLong();
    long reservaPj =
        api.postAccount(
                ana,
                Map.of(
                    "name", "Reserva PJ",
                    "type", "CHECKING",
                    "holderType", "PJ",
                    "includeInBalance", false))
            .get("id")
            .asLong();
    long orphan = api.cardOn(ana, "Cartão antigo", 10, 17, checkingPj).get("id").asLong();

    // Atrasados de meses anteriores e movimentos realizados.
    api.createGroup(
        ana, api.variableBody("Frete", "80.00", cashPj, food, "2026-09-01", "2026-09-10"));
    api.createGroup(
        ana, api.variableBody("Luz", "90.00", checkingPf, food, "2026-10-01", "2026-10-05"));
    api.createGroup(
        ana, api.variableBody("Bônus", "500.00", cashPf, salary, "2026-10-01", "2026-10-05"));
    pay(api.variableBody("Feira", "40.00", cashPf, food, "2026-10-01", "2026-10-08"), null);
    // Crediário PJ pago por conta PF, e outro item do crediário ainda em aberto.
    pay(
        api.variableBody("Estoque", "120.00", crediarioPj, food, "2026-10-01", "2026-10-20"),
        checkingPf);
    api.createGroup(
        ana, api.variableBody("Reposição", "60.00", crediarioPj, food, "2026-11-01", "2026-11-25"));
    // Cartão anterior ao vínculo: fatura de setembro paga em parte, e uma compra em novembro.
    api.createGroup(ana, api.variableBody("Passagem", "100.00", orphan, food, "2026-09-02", null));
    api.payInvoice(ana, orphan, "2026-09", "30.00", "2026-10-01").andExpect(status().isCreated());
    api.createGroup(ana, api.variableBody("Hotel", "55.00", orphan, food, "2026-11-02", null));
    jdbc.update("update accounts set bank_account_id = null where id = ?", orphan);
    // Cartões vinculados.
    api.createGroup(ana, api.variableBody("Mercado", "300.00", cardPf, food, "2026-11-02", null));
    api.createGroup(ana, api.variableBody("Anúncios", "400.00", cardPj, food, "2026-11-03", null));
    api.payInvoice(ana, cardPj, "2026-11", "150.00", "2026-11-08").andExpect(status().isCreated());
    // Transferências entre titulares, realizadas e futuras.
    api.transfer(ana, checkingPj, checkingPf, "2500.00", "2026-10-07");
    api.transfer(ana, checkingPf, checkingPj, "500.00", "2026-11-09");
    api.transfer(ana, cashPf, cashPj, "20.00", "2026-10-15");
    api.transfer(ana, checkingPj, checkingPf, "70.00", "2026-11-20");
    api.transfer(ana, checkingPj, reservaPj, "33.00", "2026-11-22");

    api.call(ana, HttpMethod.GET, "/accounts/" + orphan, null)
        .andExpect(jsonPath("$.holderType").value("PF"));

    // Saldos.
    assertAdditive("/balances", "total", "unlinkedCardPayments");
    assertThat(api.get(ana, "/balances?holderType=PF").get("unlinkedCardPayments").asText())
        .isEqualTo("30.00");
    assertPartition(
        ids(api.get(ana, "/balances").get("accounts"), "accountId"),
        ids(api.get(ana, "/balances?holderType=PF").get("accounts"), "accountId"),
        ids(api.get(ana, "/balances?holderType=PJ").get("accounts"), "accountId"));

    // Painel e histórico.
    for (String month : new String[] {"2026-09", "2026-10", "2026-11", "2026-12"}) {
      assertAdditive(
          "/dashboard?month=" + month,
          "totalMonth",
          "totalToDue",
          "totalPaid",
          "overdueTotal",
          "totalIncome",
          "totalReceived");
    }
    assertAdditiveRows("/dashboard/history?months=6&until=2026-11", "income", "expense", "net");

    // Fluxo mensal (passado, atual e futuro) e curva diária dos três tipos de mês.
    assertAdditiveRows(
        "/cashflow?from=2026-09&months=6",
        "expectedIncome",
        "expectedExpense",
        "residual",
        "openingBalance",
        "projectedEndBalance");
    for (String month : new String[] {"2026-10", "2026-11", "2027-01"}) {
      String url = "/cashflow/daily?month=" + month;
      assertAdditive(url, "openingBalance");
      JsonNode all = api.get(ana, url).get("days");
      JsonNode pf = api.get(ana, url + "&holderType=PF").get("days");
      JsonNode pj = api.get(ana, url + "&holderType=PJ").get("days");
      assertThat(pf).hasSameSizeAs(all);
      assertThat(pj).hasSameSizeAs(all);
      for (int i = 0; i < all.size(); i++) {
        assertSum(all.get(i), pf.get(i), pj.get(i), "projectedBalance");
      }
    }

    // Lançamentos: PF e PJ não se sobrepõem e juntos dão todos.
    assertPartition(
        ids(api.get(ana, "/transactions?size=100").get("content"), "id"),
        ids(api.get(ana, "/transactions?size=100&holderType=PF").get("content"), "id"),
        ids(api.get(ana, "/transactions?size=100&holderType=PJ").get("content"), "id"));
  }

  private long cash(String name, String holderType, String opening) throws Exception {
    return api.postAccount(
            ana,
            Map.of(
                "name", name,
                "type", "CASH",
                "holderType", holderType,
                "openingBalance", opening))
        .get("id")
        .asLong();
  }

  private void pay(Map<String, Object> group, Long paidFromAccountId) throws Exception {
    JsonNode transaction = api.createGroup(ana, group).get("transactions").get(0);
    Map<String, Object> body = new HashMap<>();
    body.put("paymentDate", transaction.get("dueDate").asText());
    body.put("paidFromAccountId", paidFromAccountId);
    api.call(ana, HttpMethod.POST, "/transactions/" + transaction.get("id").asLong() + "/pay", body)
        .andExpect(status().isOk());
  }

  private void assertAdditive(String url, String... fields) throws Exception {
    String separator = url.contains("?") ? "&" : "?";
    JsonNode all = api.get(ana, url);
    JsonNode pf = api.get(ana, url + separator + "holderType=PF");
    JsonNode pj = api.get(ana, url + separator + "holderType=PJ");
    for (String field : fields) {
      assertSum(all, pf, pj, field);
    }
  }

  private void assertAdditiveRows(String url, String... fields) throws Exception {
    JsonNode all = api.get(ana, url);
    JsonNode pf = api.get(ana, url + "&holderType=PF");
    JsonNode pj = api.get(ana, url + "&holderType=PJ");
    assertThat(all.size()).isPositive();
    assertThat(pf).hasSameSizeAs(all);
    assertThat(pj).hasSameSizeAs(all);
    for (int i = 0; i < all.size(); i++) {
      for (String field : fields) {
        assertSum(all.get(i), pf.get(i), pj.get(i), field);
      }
    }
  }

  private static void assertSum(JsonNode all, JsonNode pf, JsonNode pj, String field) {
    assertThat(decimal(pf, field).add(decimal(pj, field)))
        .as("%s: PF + PJ = Todos", field)
        .isEqualByComparingTo(decimal(all, field));
  }

  private static BigDecimal decimal(JsonNode node, String field) {
    return new BigDecimal(node.get(field).asText());
  }

  private static List<Long> ids(JsonNode items, String field) {
    List<Long> ids = new ArrayList<>();
    items.forEach(item -> ids.add(item.get(field).asLong()));
    return ids;
  }

  private static void assertPartition(List<Long> all, List<Long> pf, List<Long> pj) {
    assertThat(pf).isNotEmpty().doesNotContainAnyElementsOf(pj);
    assertThat(pj).isNotEmpty();
    List<Long> union = new ArrayList<>(pf);
    union.addAll(pj);
    assertThat(union).containsExactlyInAnyOrderElementsOf(all);
  }
}
