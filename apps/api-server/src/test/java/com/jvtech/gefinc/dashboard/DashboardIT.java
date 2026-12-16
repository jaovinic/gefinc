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
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * Relógio dos testes: 10/11/2026. Novembro/2026: Mercado R$ 150,00 (vence 15, pendente), Luz R$
 * 90,50 (venceu dia 5, atrasada), Cinema R$ 40,00 (paga) e, no cartão Nubank (fecha 10, vence 17),
 * Mouse R$ 100,00 (fatura de novembro, vence 17). Salário (receita) não entra nos totais de
 * despesas.
 */
class DashboardIT extends IntegrationTestBase {

  private TestApi api;
  private TestUsers users;
  private TestUser ana;
  private long checking;
  private long card;
  private long food;
  private long leisure;
  private long shopping;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    checking = api.checking(ana, "Itaú");
    card = api.card(ana, "Nubank", 10, 17);
    food = api.category(ana, "Alimentação");
    leisure = api.category(ana, "Lazer");
    shopping = api.category(ana, "Compras");
    long salary = api.category(ana, "Salário");

    api.createGroup(
        ana, api.variableBody("Mercado", "150.00", checking, food, "2026-11-08", "2026-11-15"));
    api.createGroup(
        ana, api.variableBody("Luz", "90.50", checking, food, "2026-11-01", "2026-11-05"));
    JsonNode cinema =
        api.createGroup(
            ana,
            api.variableBody("Cinema", "40.00", checking, leisure, "2026-11-08", "2026-11-08"));
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + cinema.get("transactions").get(0).get("id").asLong() + "/pay",
            Map.of("paymentDate", "2026-11-08"))
        .andExpect(status().isOk());
    api.createGroup(
        ana,
        api.variableBody("Mouse", "100.00", card, shopping, "2026-11-05", null)); // vence 17/11
    api.createGroup(
        ana, api.fixedBody("Salário", "5000.00", checking, salary, "2026-11-05", "2026-11-05"));
  }

  private JsonNode dashboard(String month) throws Exception {
    return api.get(ana, "/dashboard?month=" + month);
  }

  @Test
  void indicadoresDoMesPorVencimentoDesconsideraReceitas() throws Exception {
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.month").value("2026-11"))
        .andExpect(jsonPath("$.totalMonth").value("380.50"))
        .andExpect(jsonPath("$.totalPaid").value("40.00"))
        .andExpect(jsonPath("$.totalToDue").value("250.00")) // Mercado 150 + fatura do Nubank 100
        .andExpect(jsonPath("$.overdueTotal").value("90.50"));
  }

  @Test
  void gastosPorCategoriaOrdenadosEPorCartao() throws Exception {
    JsonNode november = dashboard("2026-11");

    JsonNode categories = november.get("byCategory");
    assertThat(categories).hasSize(3);
    assertThat(categories.get(0).get("name").asText()).isEqualTo("Alimentação"); // 150 + 90,50
    assertThat(categories.get(0).get("amount").asText()).isEqualTo("240.50");
    assertThat(categories.get(0).get("colorHex").asText()).matches("^#[0-9A-Fa-f]{6}$");
    assertThat(categories.get(1).get("name").asText()).isEqualTo("Compras");
    assertThat(categories.get(2).get("name").asText()).isEqualTo("Lazer");

    JsonNode cards = november.get("byCard");
    assertThat(cards).hasSize(1);
    assertThat(cards.get(0).get("name").asText()).isEqualTo("Nubank");
    assertThat(cards.get(0).get("amount").asText()).isEqualTo("100.00");

    assertThat(november.get("byStoreCredit")).isEmpty();

    JsonNode incomes = november.get("byIncomeCategory");
    assertThat(incomes).hasSize(1);
    assertThat(incomes.get(0).get("name").asText()).isEqualTo("Salário");
    assertThat(incomes.get(0).get("amount").asText()).isEqualTo("5000.00");
    assertThat(incomes.get(0).get("colorHex").asText()).matches("^#[0-9A-Fa-f]{6}$");
  }

  @Test
  void gastosPorCrediarioOrdenadosPorValorENomeSemEntrarEmByCardEIsoladosPorUsuario()
      throws Exception {
    long casasBahia = api.storeCredit(ana, "Casas Bahia");
    long magalu = api.storeCredit(ana, "Magalu");
    long lojasCem = api.storeCredit(ana, "Lojas Cem");

    // Casas Bahia: 150 pendente + 100 paga = 250.00
    api.createGroup(
        ana, api.variableBody("Sofá", "150.00", casasBahia, shopping, "2026-11-02", "2026-11-18"));
    JsonNode paga =
        api.createGroup(
            ana,
            api.variableBody(
                "Liquidificador", "100.00", casasBahia, shopping, "2026-11-03", "2026-11-09"));
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + paga.get("transactions").get(0).get("id").asLong() + "/pay",
            Map.of("paymentDate", "2026-11-09", "paidFromAccountId", checking))
        .andExpect(status().isOk());

    // Empate em 120.00 para testar desempate alfabético: Lojas Cem antes de Magalu
    api.createGroup(
        ana,
        api.variableBody("Ventilador", "120.00", magalu, shopping, "2026-11-04", "2026-11-20"));
    api.createGroup(
        ana,
        api.variableBody("Cafeteira", "120.00", lojasCem, shopping, "2026-11-04", "2026-11-21"));

    // Outro mês não entra em 2026-11
    api.createGroup(
        ana, api.variableBody("TV", "900.00", magalu, shopping, "2026-11-05", "2026-12-10"));

    // Outro usuário não interfere
    TestUser bia = users.registerAndLogin("bia-cred@example.com");
    long biaCred = api.storeCredit(bia, "Loja da Bia");
    long biaCat = api.category(bia, "Compras");
    api.createGroup(
        bia, api.variableBody("Mesa", "800.00", biaCred, biaCat, "2026-11-05", "2026-11-15"));

    JsonNode november =
        api.json(
            api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    JsonNode storeCredits = november.get("byStoreCredit");
    assertThat(storeCredits).hasSize(3);
    assertThat(storeCredits.get(0).get("accountId").asLong()).isEqualTo(casasBahia);
    assertThat(storeCredits.get(0).get("name").asText()).isEqualTo("Casas Bahia");
    assertThat(storeCredits.get(0).get("amount").asText()).isEqualTo("250.00");
    assertThat(storeCredits.get(1).get("accountId").asLong()).isEqualTo(lojasCem);
    assertThat(storeCredits.get(1).get("name").asText()).isEqualTo("Lojas Cem");
    assertThat(storeCredits.get(1).get("amount").asText()).isEqualTo("120.00");
    assertThat(storeCredits.get(2).get("accountId").asLong()).isEqualTo(magalu);
    assertThat(storeCredits.get(2).get("name").asText()).isEqualTo("Magalu");
    assertThat(storeCredits.get(2).get("amount").asText()).isEqualTo("120.00");

    // byCard continua trazendo apenas o cartão Nubank
    assertThat(november.get("byCard")).hasSize(1);
    assertThat(november.get("byCard").get(0).get("name").asText()).isEqualTo("Nubank");
  }

  @Test
  void pagamentoParcialDaFaturaEntraEmTotalPagoEReduzOAVencer() throws Exception {
    api.payInvoice(ana, card, "2026-11", "30.00", "2026-11-10").andExpect(status().isCreated());

    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(jsonPath("$.totalMonth").value("380.50"))
        .andExpect(jsonPath("$.totalPaid").value("70.00")) // Cinema 40 + 30 da fatura
        .andExpect(jsonPath("$.totalToDue").value("220.00")); // Mercado 150 + restante da fatura 70
  }

  @Test
  void quitarAFaturaNaoContaDuasVezesOsItensQuitados() throws Exception {
    api.payInvoice(ana, card, "2026-11", "30.00", "2026-11-10").andExpect(status().isCreated());
    api.settleInvoice(ana, card, "2026-11", "2026-11-10").andExpect(status().isCreated());

    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(
            jsonPath("$.totalPaid")
                .value("140.00")) // Cinema 40 + pagamentos 100 (o Mouse quitado não soma de novo)
        .andExpect(jsonPath("$.totalToDue").value("150.00"));
  }

  @Test
  void pagamentoDeFaturaEAtribuidoAoMesDoVencimentoNaoAoMesDoPagamento() throws Exception {
    api.decemberPurchase(ana, card, shopping, "Notebook", "600.00");
    api.payInvoice(ana, card, "2026-12", "300.00", "2026-11-20").andExpect(status().isCreated());

    assertThat(dashboard("2026-11").get("totalPaid").asText())
        .isEqualTo("40.00"); // sem os 300 de dezembro
    JsonNode december = dashboard("2026-12");
    assertThat(december.get("totalPaid").asText()).isEqualTo("300.00");
    assertThat(december.get("totalMonth").asText()).isEqualTo("600.00");
    assertThat(december.get("totalToDue").asText()).isEqualTo("300.00");
  }

  @Test
  void compraNoCartaoDepoisDoFechamentoSoApareceNoMesDoVencimento() throws Exception {
    api.decemberPurchase(
        ana, card, shopping, "Notebook", "600.00"); // comprado em 12/11, vence 17/12

    assertThat(dashboard("2026-11").get("totalMonth").asText()).isEqualTo("380.50");
    assertThat(dashboard("2026-12").get("totalMonth").asText()).isEqualTo("600.00");
  }

  @Test
  void faturaVencidaEPendenteViraAtrasada() throws Exception {
    clock.advance(Duration.ofDays(10)); // 20/11: a fatura venceu no dia 17
    TestUser token =
        new TestUser(
            ana.id(),
            ana.email(),
            users.login("ana@example.com", TestUsers.PASSWORD).get("accessToken").asText());

    JsonNode november = api.get(token, "/dashboard?month=2026-11");
    // Luz 90,50 + Mercado 150 (venceu dia 15) + fatura 100 (venceu dia 17)
    assertThat(november.get("overdueTotal").asText()).isEqualTo("340.50");
    assertThat(november.get("totalToDue").asText()).isEqualTo("0.00");
  }

  @Test
  void mesSemLancamentosVemZerado() throws Exception {
    api.call(ana, HttpMethod.GET, "/dashboard?month=2030-01", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalMonth").value("0.00"))
        .andExpect(jsonPath("$.totalToDue").value("0.00"))
        .andExpect(jsonPath("$.totalPaid").value("0.00"))
        .andExpect(jsonPath("$.overdueTotal").value("0.00"))
        .andExpect(jsonPath("$.byCategory.length()").value(0))
        .andExpect(jsonPath("$.byCard.length()").value(0))
        .andExpect(jsonPath("$.byStoreCredit.length()").value(0))
        .andExpect(jsonPath("$.byIncomeCategory.length()").value(0));
  }

  @Test
  void outroUsuarioNaoEnxergaOPainelDeAna() throws Exception {
    TestUser bia = users.registerAndLogin("bia@example.com");

    JsonNode empty = api.get(bia, "/dashboard?month=2026-11");
    assertThat(empty.get("totalMonth").asText()).isEqualTo("0.00");
    assertThat(empty.get("byCategory")).isEmpty();
  }

  @Test
  void mesObrigatorioEValidado() throws Exception {
    api.call(ana, HttpMethod.GET, "/dashboard", null).andExpect(status().isBadRequest());
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-13", null)
        .andExpect(status().isBadRequest());
  }

  @Test
  void lancamentoDivididoAgregaPorCategoriaSemDuplicarTotaisGerais() throws Exception {
    // Cria despesa dividida de R$ 200,00 no cartão: 120,00 Alimentação + 80,00 Compras
    Map<String, Object> splitBody =
        api.variableBody("Supermercado Split", "200.00", card, food, "2026-11-05", null);
    splitBody.put(
        "splits",
        List.of(
            Map.of("categoryId", food, "amount", "120.00"),
            Map.of("categoryId", shopping, "amount", "80.00")));
    api.createGroup(ana, splitBody);

    JsonNode nov = dashboard("2026-11");
    // Base do BeforeEach: 380.50 + 200.00 = 580.50 (zero dupla contagem)
    assertThat(nov.get("totalMonth").asText()).isEqualTo("580.50");
    // Alimentação: 150.00 (Mercado) + 90.50 (Luz) + 120.00 (split) = 360.50
    // Compras: 100.00 (base) + 80.00 (split) = 180.00
    Map<Long, String> byCat = new java.util.HashMap<>();
    nov.get("byCategory")
        .forEach(item -> byCat.put(item.get("categoryId").asLong(), item.get("amount").asText()));
    assertThat(byCat.get(food)).isEqualTo("360.50");
    assertThat(byCat.get(shopping)).isEqualTo("180.00");
  }
}
