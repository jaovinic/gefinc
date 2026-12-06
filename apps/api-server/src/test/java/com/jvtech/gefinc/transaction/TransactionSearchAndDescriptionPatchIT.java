package com.jvtech.gefinc.transaction;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;

class TransactionSearchAndDescriptionPatchIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private TestUser bruno;
  private long checking;
  private long cash;
  private long food;
  private long leisure;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana.search@example.com");
    bruno = users.registerAndLogin("bruno.search@example.com");
    checking = api.checking(ana, "Itaú");
    cash = api.account(ana, "Carteira", "CASH", null, null).get("id").asLong();
    food = api.category(ana, "Alimentação");
    leisure = api.category(ana, "Lazer");
  }

  private long variable(String desc, String amount, long account, long category, String due)
      throws Exception {
    JsonNode group =
        api.createGroup(ana, api.variableBody(desc, amount, account, category, due, due));
    return group.get("transactions").get(0).get("id").asLong();
  }

  private List<String> descriptions(TestUser user, String query) throws Exception {
    JsonNode page =
        api.json(
            api.call(user, HttpMethod.GET, "/transactions" + query, null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    return extractDescriptions(page);
  }

  private List<String> descriptionsByQ(TestUser user, String q, boolean validateContract)
      throws Exception {
    var actions =
        mockMvc
            .perform(
                get("/transactions")
                    .header(HttpHeaders.AUTHORIZATION, user.bearer())
                    .queryParam("q", q))
            .andExpect(status().isOk());
    if (validateContract) {
      actions.andExpect(matchesContract());
    }
    return extractDescriptions(api.json(actions));
  }

  private static List<String> extractDescriptions(JsonNode page) {
    List<String> result = new ArrayList<>();
    for (JsonNode item : page.get("content")) {
      result.add(item.get("description").asText());
    }
    return result;
  }

  @Test
  void buscaPorDescricaoSemDiferenciarCaixaECombinadaComOutrosFiltros() throws Exception {
    variable("Supermercado Extra", "150.00", checking, food, "2026-11-15");
    long paid = variable("Mercado Central", "80.00", cash, food, "2026-11-18");
    variable("Cinema", "45.00", cash, leisure, "2026-11-20");
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + paid + "/pay",
            Map.of("paymentDate", "2026-11-18"))
        .andExpect(status().isOk());

    assertThat(descriptions(ana, "?q=MERCADO"))
        .containsExactly("Mercado Central", "Supermercado Extra");
    assertThat(descriptions(ana, "?q=erc&status=PAID")).containsExactly("Mercado Central");
    assertThat(descriptions(ana, "?q=erc&accountId=" + checking))
        .containsExactly("Supermercado Extra");
    assertThat(descriptionsByQ(ana, "   ", false)).hasSize(3);
  }

  @Test
  void buscaEscapaCaracteresEspeciaisDeLikeLiteralmente() throws Exception {
    variable("Desconto 50% Loja", "50.00", checking, food, "2026-11-10");
    variable("Desconto 500 Loja", "500.00", checking, food, "2026-11-11");
    variable("Taxa a_b", "10.00", checking, food, "2026-11-12");
    variable("Taxa axb", "10.00", checking, food, "2026-11-13");
    variable("Pasta C:\\Docs", "20.00", checking, food, "2026-11-14");

    assertThat(descriptionsByQ(ana, "50%", true)).containsExactly("Desconto 50% Loja");
    assertThat(descriptionsByQ(ana, "a_b", true)).containsExactly("Taxa a_b");
    assertThat(descriptionsByQ(ana, "C:\\Docs", true)).containsExactly("Pasta C:\\Docs");
  }

  @Test
  void buscaRespeitaLimiteDe120CaracteresEIsolamentoPorUsuario() throws Exception {
    variable("Segredo da Ana", "100.00", checking, food, "2026-11-15");

    assertThat(descriptions(bruno, "?q=Segredo")).isEmpty();

    String ok120 = "a".repeat(120);
    api.call(ana, HttpMethod.GET, "/transactions?q=" + ok120, null)
        .andExpect(status().isOk())
        .andExpect(matchesContract());

    String tooLong = "a".repeat(121);
    api.call(ana, HttpMethod.GET, "/transactions?q=" + tooLong, null)
        .andExpect(status().isBadRequest());
  }

  @Test
  void editaDescricaoDeAvulsoPendenteSozinhaEJuntoComValorEVencimento() throws Exception {
    long id = variable("Mercado", "150.00", checking, food, "2026-11-15");
    JsonNode tx = api.get(ana, "/transactions/" + id);

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + id,
            Map.of("description", "  Supermercado Bairro  ", "version", tx.get("version").asLong()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.description").value("Supermercado Bairro"))
        .andExpect(jsonPath("$.amount").value("150.00"));

    JsonNode updated = api.get(ana, "/transactions/" + id);
    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + id,
            Map.of(
                "description",
                "Feira Orgânica",
                "amount",
                "180.00",
                "dueDate",
                "2026-11-22",
                "version",
                updated.get("version").asLong()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.description").value("Feira Orgânica"))
        .andExpect(jsonPath("$.amount").value("180.00"))
        .andExpect(jsonPath("$.dueDate").value("2026-11-22"));
  }

  @Test
  void editaDescricaoDeParceladoEFixoRefleteEmTodasAsOcorrenciasDoGrupo() throws Exception {
    Map<String, Object> installmentBody =
        api.groupBody(
            "INSTALLMENT", "Notebook", "3000.00", checking, food, "2026-11-10", "2026-11-15");
    installmentBody.put("totalInstallments", 3);
    JsonNode installmentGroup = api.createGroup(ana, installmentBody);
    JsonNode firstInstallment = installmentGroup.get("transactions").get(0);

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + firstInstallment.get("id").asLong(),
            Map.of(
                "description", "Notebook Pro", "version", firstInstallment.get("version").asLong()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.description").value("Notebook Pro"));

    assertThat(descriptions(ana, "?recurrenceType=INSTALLMENT"))
        .hasSize(3)
        .containsOnly("Notebook Pro");

    JsonNode fixedGroup =
        api.createGroup(
            ana, api.fixedBody("Internet", "120.00", checking, food, "2026-11-10", "2026-11-10"));
    JsonNode firstFixed = fixedGroup.get("transactions").get(0);

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + firstFixed.get("id").asLong(),
            Map.of("description", "Internet Fibra", "version", firstFixed.get("version").asLong()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.description").value("Internet Fibra"));

    assertThat(descriptions(ana, "?recurrenceType=FIXED"))
        .hasSize(12)
        .containsOnly("Internet Fibra");
  }

  @Test
  void despesaPagaPermiteEditarSomenteDescricaoERecusaAlteracaoFinanceira() throws Exception {
    long id = variable("Luz", "95.00", checking, food, "2026-11-15");
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + id + "/pay",
            Map.of("paymentDate", "2026-11-10"))
        .andExpect(status().isOk());
    JsonNode paidTx = api.get(ana, "/transactions/" + id);

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + id,
            Map.of("description", "Energia Elétrica", "version", paidTx.get("version").asLong()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.description").value("Energia Elétrica"))
        .andExpect(jsonPath("$.status").value("PAID"));

    JsonNode afterDesc = api.get(ana, "/transactions/" + id);
    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + id,
            Map.of(
                "description",
                "Energia Atualizada",
                "amount",
                "100.00",
                "version",
                afterDesc.get("version").asLong()))
        .andExpect(status().isConflict())
        .andExpect(matchesContract());
  }

  @Test
  void patchComDescricaoVaziaOuLongaOuVersaoDesatualizadaEhRecusado() throws Exception {
    long id = variable("Água", "60.00", checking, food, "2026-11-15");
    JsonNode tx = api.get(ana, "/transactions/" + id);
    long version = tx.get("version").asLong();

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + id,
            Map.of("description", "   ", "version", version))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("description"));

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + id,
            Map.of("description", "x".repeat(121), "version", version))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("description"));

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + id,
            Map.of("description", "Água e Esgoto", "version", version + 99))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STALE_VERSION"));
  }
}
