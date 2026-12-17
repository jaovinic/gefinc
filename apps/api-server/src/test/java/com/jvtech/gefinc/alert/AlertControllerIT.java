package com.jvtech.gefinc.alert;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

class AlertControllerIT extends IntegrationTestBase {

  @Autowired private AlertEvaluationService evaluationService;

  private TestApi api;
  private TestUser ana;
  private TestUser bia;
  private long checking;
  private long card;
  private long food;
  private long leisure;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-10T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana-alerts@example.com");
    bia = users.registerAndLogin("bia-alerts@example.com");

    Map<String, Object> checkingBody = new HashMap<>();
    checkingBody.put("name", "Itaú");
    checkingBody.put("type", "CHECKING");
    checkingBody.put("holderType", "PF");
    checkingBody.put("openingBalance", "1000.00");
    checkingBody.put("includeInBalance", true);
    checking = api.postAccount(ana, checkingBody).get("id").asLong();

    Map<String, Object> cardBody = new HashMap<>();
    cardBody.put("name", "Nubank");
    cardBody.put("type", "CREDIT_CARD");
    cardBody.put("closingDay", 12);
    cardBody.put("dueDay", 19);
    cardBody.put("bankAccountId", checking);
    cardBody.put("creditLimit", "1000.00");
    card = api.postAccount(ana, cardBody).get("id").asLong();

    food = api.category(ana, "Alimentação");
    leisure = api.category(ana, "Lazer");
  }

  @Test
  void endpointsExigemAutenticacao() throws Exception {
    mockMvc.perform(get("/alerts")).andExpect(status().isUnauthorized());
    mockMvc.perform(get("/alerts/preferences")).andExpect(status().isUnauthorized());
  }

  @Test
  void preferenciasRespeitamPadraoValidacao1A15EPersistencia() throws Exception {
    mockMvc
        .perform(get("/alerts/preferences").header(HttpHeaders.AUTHORIZATION, ana.bearer()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.budgetAlertsEnabled").value(true))
        .andExpect(jsonPath("$.cardClosingDaysBefore").value(3));

    Map<String, Object> invalidZero =
        Map.of(
            "budgetAlertsEnabled", true,
            "cardClosingAlertsEnabled", true,
            "cardClosingDaysBefore", 0,
            "lowLimitAlertsEnabled", true,
            "cashflowAlertsEnabled", true,
            "atypicalSpendingAlertsEnabled", true);
    mockMvc
        .perform(
            put("/alerts/preferences")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(invalidZero)))
        .andExpect(status().isUnprocessableEntity());

    Map<String, Object> invalidSixteen = new HashMap<>(invalidZero);
    invalidSixteen.put("cardClosingDaysBefore", 16);
    mockMvc
        .perform(
            put("/alerts/preferences")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(invalidSixteen)))
        .andExpect(status().isUnprocessableEntity());

    Map<String, Object> updated =
        Map.of(
            "budgetAlertsEnabled", false,
            "cardClosingAlertsEnabled", true,
            "cardClosingDaysBefore", 7,
            "lowLimitAlertsEnabled", false,
            "cashflowAlertsEnabled", true,
            "atypicalSpendingAlertsEnabled", false);
    mockMvc
        .perform(
            put("/alerts/preferences")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(updated)))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.budgetAlertsEnabled").value(false))
        .andExpect(jsonPath("$.cardClosingDaysBefore").value(7))
        .andExpect(jsonPath("$.lowLimitAlertsEnabled").value(false));
  }

  @Test
  void fluxoCompletoDeAlertasDeduplicacaoLeituraDispensaEIsolamentoMultiUsuario() throws Exception {
    // Cria orçamento de R$ 500 em Alimentação
    api.call(ana, HttpMethod.PUT, "/budgets/" + food, Map.of("limitAmount", "500.00"))
        .andExpect(status().isOk());

    // Lança R$ 850 no cartão (estoura orçamento de Alimentação, baixa limite < 20% e gera alerta)
    api.createGroup(
        ana, api.variableBody("Mercado mensal", "850.00", card, food, "2026-11-10", "2026-11-10"));

    // Lança despesa pendente de R$ 1500 na conta em 15/11 (saldo projetado fica negativo)
    api.createGroup(
        ana, api.variableBody("Aluguel", "1500.00", checking, leisure, "2026-11-15", "2026-11-15"));

    JsonNode list =
        api.json(
            mockMvc
                .perform(get("/alerts").header(HttpHeaders.AUTHORIZATION, ana.bearer()))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    List<String> types = new java.util.ArrayList<>();
    for (JsonNode item : list.get("items")) {
      types.add(item.get("type").asText());
    }
    assertThat(types)
        .contains("BUDGET_EXCEEDED", "CARD_CLOSING_SOON", "CARD_LOW_LIMIT", "CASHFLOW_NEGATIVE");
    int initialCount = list.get("items").size();
    assertThat(list.get("unreadCount").asInt()).isEqualTo(initialCount);

    long firstAlertId = list.get("items").get(0).get("id").asLong();

    // Outro usuário (Bia) não pode ler nem dispensar alerta da Ana -> 404
    mockMvc
        .perform(
            post("/alerts/" + firstAlertId + "/read")
                .header(HttpHeaders.AUTHORIZATION, bia.bearer()))
        .andExpect(status().isNotFound());
    mockMvc
        .perform(
            post("/alerts/" + firstAlertId + "/dismiss")
                .header(HttpHeaders.AUTHORIZATION, bia.bearer()))
        .andExpect(status().isNotFound());

    // Ana marca como lido
    mockMvc
        .perform(
            post("/alerts/" + firstAlertId + "/read")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.readAt").isNotEmpty());

    // Ana dispensa
    mockMvc
        .perform(
            post("/alerts/" + firstAlertId + "/dismiss")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer()))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.dismissedAt").isNotEmpty());

    // Reavaliação idempotente não duplica nem ressuscita alerta dispensado
    int insertedAgain = evaluationService.evaluateForUser(ana.id());
    assertThat(insertedAgain).isZero();

    JsonNode afterDismiss =
        api.json(
            mockMvc
                .perform(get("/alerts").header(HttpHeaders.AUTHORIZATION, ana.bearer()))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    assertThat(afterDismiss.get("items").size()).isEqualTo(initialCount - 1);
    assertThat(afterDismiss.get("unreadCount").asInt()).isEqualTo(initialCount - 1);
  }

  @Test
  void detectaGastoAtipicoPorCategoriaELancamentoSplitAwareSemDuplaContagem() throws Exception {
    // Histórico nos 3 meses anteriores (ago, set, out): 1 lançamento/mês de R$ 100 em Alimentação
    // = 3 lançamentos históricos (média R$ 100/mês e R$ 100/lançamento)
    api.createGroup(
        ana, api.variableBody("Mercado Ago", "100.00", checking, food, "2026-08-10", "2026-08-10"));
    api.createGroup(
        ana, api.variableBody("Mercado Set", "100.00", checking, food, "2026-09-10", "2026-09-10"));
    api.createGroup(
        ana, api.variableBody("Mercado Out", "100.00", checking, food, "2026-10-10", "2026-10-10"));

    // Em novembro, lança R$ 300 dividido: R$ 260 Alimentação (>= 150% da média 100 e >= 250% de
    // 100)
    // e R$ 40 Lazer (sem histórico)
    Map<String, Object> splitBody =
        api.variableBody(
            "Compra grande dividida", "300.00", checking, food, "2026-11-10", "2026-11-10");
    splitBody.put(
        "splits",
        List.of(
            Map.of("categoryId", food, "amount", "260.00"),
            Map.of("categoryId", leisure, "amount", "40.00")));
    api.createGroup(ana, splitBody);

    JsonNode list =
        api.json(
            mockMvc
                .perform(get("/alerts").header(HttpHeaders.AUTHORIZATION, ana.bearer()))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    List<String> types = new java.util.ArrayList<>();
    for (JsonNode item : list.get("items")) {
      types.add(item.get("type").asText());
    }
    assertThat(types).contains("ATYPICAL_CATEGORY_SPENDING", "ATYPICAL_TRANSACTION");
  }
}
