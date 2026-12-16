package com.jvtech.gefinc.goal;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Atalhos dos testes de metas: contas com saldo, metas, aportes, resgates e exclusões. */
final class GoalSupport {

  final TestApi api;
  private final MockMvc mockMvc;
  private final ObjectMapper mapper;

  GoalSupport(MockMvc mockMvc, ObjectMapper mapper) {
    this.mockMvc = mockMvc;
    this.mapper = mapper;
    this.api = new TestApi(mockMvc, mapper);
  }

  /** Conta bancária PF com saldo inicial (o saldo vem do {@code openingBalance}). */
  long checking(TestUser user, String name, String opening) throws Exception {
    return checking(user, name, "PF", opening, true);
  }

  long checking(TestUser user, String name, String holder, String opening, boolean inBalance)
      throws Exception {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("name", name);
    body.put("type", "CHECKING");
    body.put("holderType", holder);
    body.put("openingBalance", opening);
    body.put("includeInBalance", inBalance);
    return api.postAccount(user, body).get("id").asLong();
  }

  long cash(TestUser user, String name, String opening) throws Exception {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("name", name);
    body.put("type", "CASH");
    body.put("openingBalance", opening);
    return api.postAccount(user, body).get("id").asLong();
  }

  /** Cria a meta (espera 201) e devolve o corpo. */
  JsonNode goal(TestUser user, String name, String target, String initial) throws Exception {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("name", name);
    body.put("targetAmount", target);
    if (initial != null) {
      body.put("initialAmount", initial);
    }
    return api.json(
        api.call(user, HttpMethod.POST, "/goals", body).andExpect(status().isCreated()));
  }

  long goalId(TestUser user, String name, String target, String initial) throws Exception {
    return goal(user, name, target, initial).get("id").asLong();
  }

  Map<String, Object> contributionBody(long accountId, String amount) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("amount", amount);
    body.put("accountId", accountId);
    return body;
  }

  ResultActions contribute(TestUser user, long goalId, long accountId, String amount)
      throws Exception {
    return api.call(
        user,
        HttpMethod.POST,
        "/goals/" + goalId + "/contributions",
        contributionBody(accountId, amount));
  }

  /** Aporte ou resgate aceito (espera 201); devolve a movimentação. */
  JsonNode contributeOk(TestUser user, long goalId, long accountId, String amount)
      throws Exception {
    return api.json(contribute(user, goalId, accountId, amount).andExpect(status().isCreated()));
  }

  Map<String, Object> scheduleBody(
      long accountId, String amount, String frequency, String startDate, boolean active) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("accountId", accountId);
    body.put("amount", amount);
    body.put("frequency", frequency);
    body.put("startDate", startDate);
    body.put("active", active);
    return body;
  }

  ResultActions putSchedule(TestUser user, long goalId, Map<String, Object> body) throws Exception {
    return api.call(user, HttpMethod.PUT, "/goals/" + goalId + "/auto-contribution", body);
  }

  ResultActions removeContribution(TestUser user, long goalId, long contributionId)
      throws Exception {
    return api.call(
        user, HttpMethod.DELETE, "/goals/" + goalId + "/contributions/" + contributionId, null);
  }

  ResultActions removeContributionWithKey(
      TestUser user, long goalId, long contributionId, String key) throws Exception {
    return mockMvc.perform(
        delete("/goals/" + goalId + "/contributions/" + contributionId)
            .header(HttpHeaders.AUTHORIZATION, user.bearer())
            .header("Idempotency-Key", key));
  }

  ResultActions contributeWithKey(
      TestUser user, long goalId, long accountId, String amount, String key) throws Exception {
    return mockMvc.perform(
        post("/goals/" + goalId + "/contributions")
            .header(HttpHeaders.AUTHORIZATION, user.bearer())
            .header("Idempotency-Key", key)
            .contentType(MediaType.APPLICATION_JSON)
            .content(mapper.writeValueAsString(contributionBody(accountId, amount))));
  }

  JsonNode contributions(TestUser user, long goalId) throws Exception {
    return api.get(user, "/goals/" + goalId + "/contributions");
  }

  /** Meta como o servidor a devolve em {@code GET /goals}. */
  JsonNode goalOf(TestUser user, long goalId) throws Exception {
    for (JsonNode g : api.get(user, "/goals").get("items")) {
      if (g.get("id").asLong() == goalId) {
        return g;
      }
    }
    throw new IllegalStateException("Meta fora da lista: " + goalId);
  }

  String current(TestUser user, long goalId) throws Exception {
    return goalOf(user, goalId).get("currentAmount").asText();
  }

  String external(TestUser user, long goalId) throws Exception {
    return goalOf(user, goalId).get("externalAmount").asText();
  }

  String balance(TestUser user, long accountId) throws Exception {
    return api.balanceOf(user, accountId);
  }

  String total(TestUser user) throws Exception {
    return api.get(user, "/balances").get("total").asText();
  }

  /** Entra de novo depois de avançar o relógio (o token de acesso expira em 15 minutos). */
  TestUser relogin(TestUser user) throws Exception {
    return new TestUser(
        user.id(),
        user.email(),
        new TestUsers(mockMvc, mapper)
            .login(user.email(), TestUsers.PASSWORD)
            .get("accessToken")
            .asText());
  }
}
