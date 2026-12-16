package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static com.jvtech.gefinc.support.ContractAssertions.responseMatchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.servlet.ResultActions;

/**
 * Aviso de aporte automático pulado: {@code skippedContributions} em {@code GET /goals} e {@code
 * POST /goals/{goalId}/skipped-contributions/dismiss}. Horários em UTC; São Paulo é UTC-3.
 */
class GoalSkippedContributionIT extends IntegrationTestBase {

  private static final String TODAY = "2026-11-10";

  @Autowired private GoalAutoContributionJob job;

  private GoalSupport goals;
  private TestUser ana;
  private long bank;
  private long rich;
  private long goal;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    bank = goals.checking(ana, "Itaú", "0.00");
    rich = goals.checking(ana, "Reserva", "10000.00");
    goal = goals.goalId(ana, "Viagem", "5000.00", null);
  }

  private void at(String date) throws Exception {
    clock.set(Instant.parse(date + "T12:00:00Z"));
    ana = goals.relogin(ana);
  }

  /** Liga o automático diário a partir de hoje; sem saldo na conta, hoje fica registrado. */
  private void skipping(long goalId) throws Exception {
    goals
        .putSchedule(ana, goalId, goals.scheduleBody(bank, "10.00", "DAILY", TODAY, true))
        .andExpect(status().isOk());
  }

  /** Três dias pulados (10, 11 e 12) e o relógio no dia 13, sem o job do dia 13. */
  private void threeSkippedDays() throws Exception {
    skipping(goal);
    at("2026-11-11");
    job.runDue();
    at("2026-11-12");
    job.runDue();
    at("2026-11-13");
  }

  private JsonNode summary(TestUser user, String query) throws Exception {
    return goals.api.json(
        goals
            .api
            .call(user, HttpMethod.GET, "/goals" + query, null)
            .andExpect(status().isOk())
            .andExpect(matchesContract()));
  }

  /** Cada item como {@code goalId|goalName|count|lastDate}. */
  private List<String> skipped(TestUser user, String query) throws Exception {
    JsonNode list = summary(user, query).get("skippedContributions");
    assertThat(list).as("skippedContributions").isNotNull();
    List<String> items = new ArrayList<>();
    for (JsonNode item : list) {
      items.add(
          item.get("goalId").asLong()
              + "|"
              + item.get("goalName").asText()
              + "|"
              + item.get("count").asInt()
              + "|"
              + item.get("lastDate").asText());
    }
    return items;
  }

  private List<String> skipped() throws Exception {
    return skipped(ana, "");
  }

  private String item(long goalId, String name, int count, String lastDate) {
    return goalId + "|" + name + "|" + count + "|" + lastDate;
  }

  private ResultActions dismiss(TestUser user, long goalId, Map<String, ?> body) throws Exception {
    return goals.api.call(
        user, HttpMethod.POST, "/goals/" + goalId + "/skipped-contributions/dismiss", body);
  }

  private void dismissOk(long goalId, String through) throws Exception {
    dismiss(ana, goalId, Map.of("through", through))
        .andExpect(status().isNoContent())
        .andExpect(matchesContract());
  }

  private int dismissedRows() {
    return jdbc.queryForObject(
        "select count(*) from goal_schedule_runs where dismissed_at is not null", Integer.class);
  }

  private void patchStatus(long goalId, String newStatus) throws Exception {
    long version = goals.goalOf(ana, goalId).get("version").asLong();
    goals
        .api
        .call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goalId,
            Map.of("version", version, "status", newStatus))
        .andExpect(status().isOk());
  }

  @Test
  void semMetasOuSemFalhaAListaVemVazia() throws Exception {
    assertThat(skipped()).isEmpty();
    TestUser carol = new TestUsers(mockMvc, objectMapper).registerAndLogin("carol@example.com");
    assertThat(skipped(carol, "")).isEmpty();
  }

  @Test
  void aFalhaDeHojeSoApareceAPartirDeAmanha() throws Exception {
    skipping(goal);
    assertThat(skipped()).isEmpty();

    // 23h59 em São Paulo ainda é o mesmo dia.
    clock.set(Instant.parse("2026-11-11T02:59:00Z"));
    ana = goals.relogin(ana);
    assertThat(skipped()).isEmpty();

    clock.set(Instant.parse("2026-11-11T03:00:00Z"));
    ana = goals.relogin(ana);
    assertThat(skipped()).containsExactly(item(goal, "Viagem", 1, TODAY));
  }

  @Test
  void umItemPorMetaComContagemEUltimoDia() throws Exception {
    long car = goals.goalId(ana, "Carro", "5000.00", null);
    long paid = goals.goalId(ana, "Paga", "5000.00", null);
    goals
        .putSchedule(ana, paid, goals.scheduleBody(rich, "10.00", "DAILY", TODAY, true))
        .andExpect(status().isOk());
    skipping(car);
    threeSkippedDays();

    assertThat(skipped())
        .containsExactlyInAnyOrder(
            item(goal, "Viagem", 3, "2026-11-12"), item(car, "Carro", 3, "2026-11-12"));
  }

  @Test
  void naoDependeDoFiltroDeStatus() throws Exception {
    threeSkippedDays();

    for (String query : List.of("?status=ACTIVE", "?status=COMPLETED", "?status=ARCHIVED")) {
      assertThat(skipped(ana, query))
          .as(query)
          .containsExactly(item(goal, "Viagem", 3, "2026-11-12"));
    }
  }

  @Test
  void permaneceComAporteDepoisAgendaPausadaEditadaOuRemovidaEMetaNaoAtiva() throws Exception {
    threeSkippedDays();
    List<String> expected = Collections.singletonList(item(goal, "Viagem", 3, "2026-11-12"));

    goals.contributeOk(ana, goal, rich, "50.00");
    assertThat(skipped()).isEqualTo(expected);

    Map<String, Object> paused = goals.scheduleBody(bank, "25.00", "WEEKLY", TODAY, false);
    paused.put("version", 0);
    goals.putSchedule(ana, goal, paused).andExpect(status().isOk());
    assertThat(skipped()).isEqualTo(expected);

    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal + "/auto-contribution", null)
        .andExpect(status().isNoContent());
    assertThat(skipped()).isEqualTo(expected);

    patchStatus(goal, "COMPLETED");
    assertThat(skipped()).isEqualTo(expected);
    patchStatus(goal, "ARCHIVED");
    assertThat(skipped()).isEqualTo(expected);
  }

  @Test
  void someQuandoAMetaEExcluida() throws Exception {
    threeSkippedDays();

    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal, null)
        .andExpect(status().isNoContent());

    assertThat(skipped()).isEmpty();
  }

  @Test
  void descartarAteOUltimoDiaVistoLimpaOAvisoEUmaFalhaNovaVoltaAAvisar() throws Exception {
    threeSkippedDays();

    dismissOk(goal, "2026-11-12");

    assertThat(skipped()).isEmpty();
    assertThat(dismissedRows()).isEqualTo(3);

    job.runDue();
    at("2026-11-14");
    assertThat(skipped()).containsExactly(item(goal, "Viagem", 1, "2026-11-13"));
  }

  @Test
  void descarteParcialMantemOsDiasMaisNovos() throws Exception {
    threeSkippedDays();

    dismissOk(goal, "2026-11-11");

    assertThat(skipped()).containsExactly(item(goal, "Viagem", 1, "2026-11-12"));
  }

  @Test
  void dataFuturaNuncaDescartaDeAntemao() throws Exception {
    threeSkippedDays();
    job.runDue();

    dismissOk(goal, "2027-01-01");

    assertThat(dismissedRows()).isEqualTo(3);
    at("2026-11-14");
    assertThat(skipped()).containsExactly(item(goal, "Viagem", 1, "2026-11-13"));
  }

  @Test
  void descartarEIdempotenteEValeSemAgendaEmQualquerStatus() throws Exception {
    long idle = goals.goalId(ana, "Sem agenda", "5000.00", null);
    dismissOk(idle, "2026-11-09");

    threeSkippedDays();
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal + "/auto-contribution", null)
        .andExpect(status().isNoContent());
    patchStatus(goal, "ARCHIVED");

    dismissOk(goal, "2026-11-12");
    String first = dismissedAt();
    at("2026-11-14");
    dismissOk(goal, "2026-11-12");

    assertThat(skipped()).isEmpty();
    // Repetir não regrava o momento do primeiro descarte.
    assertThat(dismissedAt()).isEqualTo(first);
  }

  private String dismissedAt() {
    return jdbc.queryForObject(
        "select string_agg(dismissed_at::text, ',' order by occurrence_date)"
            + " from goal_schedule_runs",
        String.class);
  }

  @Test
  void oJobNaoSobrescreveUmDescarte() throws Exception {
    skipping(goal);
    jdbc.update("update goal_schedule_runs set dismissed_at = now()");
    goals
        .api
        .call(
            ana, HttpMethod.POST, "/transfers", goals.api.transferBody(rich, bank, "100.00", TODAY))
        .andExpect(status().isCreated());

    assertThat(job.runDue()).isEqualTo(1);

    assertThat(dismissedRows()).isEqualTo(1);
  }

  @Test
  void throughAusenteOuInvalidoEhRecusadoNoCampo() throws Exception {
    threeSkippedDays();

    List<Map<String, Object>> invalid =
        List.of(
            Map.of(),
            Collections.singletonMap("through", null),
            Map.of("through", ""),
            Map.of("through", "12/11/2026"),
            Map.of("through", "2026-02-30"),
            Map.of("through", 20261112),
            Map.of("through", List.of("2026-11-12")),
            Map.of("through", "1899-12-31"),
            Map.of("through", "+999999999-01-01"));

    for (Map<String, Object> body : invalid) {
      dismiss(ana, goal, body)
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[0].field").value("through"))
          .andExpect(responseMatchesContract());
    }
    assertThat(dismissedRows()).isZero();
  }

  @Test
  void metaInexistenteExcluidaOuAlheiaRespondeNaoEncontrada() throws Exception {
    threeSkippedDays();
    long deleted = goals.goalId(ana, "Apagada", "5000.00", null);
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + deleted, null)
        .andExpect(status().isNoContent());
    Map<String, String> body = Map.of("through", "2026-11-12");

    dismiss(ana, deleted, body).andExpect(status().isNotFound()).andExpect(matchesContract());
    dismiss(ana, goal + 1000, body).andExpect(status().isNotFound()).andExpect(matchesContract());
  }

  @Test
  void outroUsuarioNaoVeNemDescartaOAviso() throws Exception {
    threeSkippedDays();
    TestUser bob = new TestUsers(mockMvc, objectMapper).registerAndLogin("bob@example.com");
    long bobGoal = goals.goalId(bob, "Do Bob", "5000.00", null);

    assertThat(skipped(bob, "")).isEmpty();
    dismiss(bob, goal, Map.of("through", "2026-11-12"))
        .andExpect(status().isNotFound())
        .andExpect(matchesContract());
    dismiss(bob, bobGoal, Map.of("through", "2026-11-12")).andExpect(status().isNoContent());

    assertThat(dismissedRows()).isZero();
    assertThat(skipped()).containsExactly(item(goal, "Viagem", 3, "2026-11-12"));
  }
}
