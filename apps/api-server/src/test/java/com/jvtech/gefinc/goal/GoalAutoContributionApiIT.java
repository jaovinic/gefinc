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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.servlet.ResultActions;

/**
 * {@code PUT} e {@code DELETE /goals/{goalId}/auto-contribution} e o destino forçado do resgate.
 */
class GoalAutoContributionApiIT extends IntegrationTestBase {

  private static final String TODAY = "2026-11-10";

  private GoalSupport goals;
  private TestUser ana;
  private long bank;
  private long goal;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    bank = goals.checking(ana, "Itaú", "100.00");
    goal = goals.goalId(ana, "Viagem", "5000.00", null);
  }

  private Map<String, Object> schedule(long account, String amount) {
    return goals.scheduleBody(account, amount, "DAILY", TODAY, true);
  }

  private ResultActions put(long goalId, Map<String, Object> body) throws Exception {
    return goals.putSchedule(ana, goalId, body);
  }

  /** Grava (espera 200) e devolve o {@code autoContribution} da resposta. */
  private JsonNode saved(long goalId, Map<String, Object> body) throws Exception {
    return goals
        .api
        .json(put(goalId, body).andExpect(status().isOk()).andExpect(matchesContract()))
        .get("autoContribution");
  }

  private ResultActions removeSchedule(TestUser user, long goalId) throws Exception {
    return goals.api.call(user, HttpMethod.DELETE, "/goals/" + goalId + "/auto-contribution", null);
  }

  private JsonNode auto(long goalId) throws Exception {
    return goals.goalOf(ana, goalId).get("autoContribution");
  }

  private int count(String sql, Object... args) {
    return jdbc.queryForObject(sql, Integer.class, args);
  }

  private ResultActions patchStatus(long goalId, String newStatus) throws Exception {
    long version = goals.goalOf(ana, goalId).get("version").asLong();
    return goals.api.call(
        ana, HttpMethod.PATCH, "/goals/" + goalId, Map.of("version", version, "status", newStatus));
  }

  @Test
  void inicioHojeAportaAoSalvar() throws Exception {
    JsonNode response =
        goals.api.json(
            put(goal, schedule(bank, "30.00"))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(response.get("currentAmount").asText()).isEqualTo("30.00");
    JsonNode auto = response.get("autoContribution");
    assertThat(auto.get("accountId").asLong()).isEqualTo(bank);
    assertThat(auto.get("accountName").asText()).isEqualTo("Itaú");
    assertThat(auto.get("amount").asText()).isEqualTo("30.00");
    assertThat(auto.get("frequency").asText()).isEqualTo("DAILY");
    assertThat(auto.get("startDate").asText()).isEqualTo(TODAY);
    assertThat(auto.get("active").asBoolean()).isTrue();
    assertThat(auto.get("status").asText()).isEqualTo("ACTIVE");
    assertThat(auto.get("nextOccurrence").asText()).isEqualTo("2026-11-11");
    assertThat(auto.get("lastRun").get("date").asText()).isEqualTo(TODAY);
    assertThat(auto.get("lastRun").get("result").asText()).isEqualTo("EXECUTED");
    assertThat(auto.get("version").asLong()).isZero();
    assertThat(response.get("version").asLong())
        .isEqualTo(goals.goalOf(ana, goal).get("version").asLong());
    assertThat(goals.balance(ana, bank)).isEqualTo("70.00");
    JsonNode movement = goals.contributions(ana, goal).get(0);
    assertThat(movement.get("origin").asText()).isEqualTo("AUTOMATIC");
    assertThat(movement.get("funding").asText()).isEqualTo("ACCOUNT");
    assertThat(movement.get("contributionDate").asText()).isEqualTo(TODAY);
    assertThat(count("select count(*) from transactions")).isZero();
    assertThat(count("select count(*) from account_transfers")).isZero();
  }

  @Test
  void semSaldoRespondeOkEMantemAAgenda() throws Exception {
    JsonNode auto = saved(goal, schedule(bank, "100.01"));

    assertThat(auto.get("lastRun").get("result").asText()).isEqualTo("INSUFFICIENT_BALANCE");
    assertThat(auto.get("status").asText()).isEqualTo("ACTIVE");
    assertThat(auto.get("nextOccurrence").asText()).isEqualTo(TODAY);
    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
    assertThat(goals.balance(ana, bank)).isEqualTo("100.00");
    assertThat(auto(goal).get("lastRun").get("result").asText()).isEqualTo("INSUFFICIENT_BALANCE");
    assertThat(count("select count(*) from goal_contributions")).isZero();
  }

  @Test
  void inicioFuturoNaoAportaAgora() throws Exception {
    JsonNode auto = saved(goal, goals.scheduleBody(bank, "30.00", "WEEKLY", "2026-11-12", true));

    assertThat(auto.has("lastRun")).isFalse();
    assertThat(auto.get("nextOccurrence").asText()).isEqualTo("2026-11-12");
    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
    assertThat(count("select count(*) from goal_schedule_runs")).isZero();
  }

  @Test
  void receitaVencidaEhLiquidadaAntesDeVerificarOSaldo() throws Exception {
    long empty = goals.checking(ana, "Salário", "0.00");
    goals.api.createGroup(
        ana,
        goals.api.variableBody(
            "Salário",
            "100.00",
            empty,
            goals.api.category(ana, "Salário"),
            "2026-11-01",
            "2026-11-11"));
    clock.set(Instant.parse("2026-11-11T15:00:00Z"));
    ana = goals.relogin(ana);

    JsonNode auto = saved(goal, goals.scheduleBody(empty, "100.00", "DAILY", "2026-11-11", true));

    assertThat(auto.get("lastRun").get("result").asText()).isEqualTo("EXECUTED");
    assertThat(goals.balance(ana, empty)).isEqualTo("0.00");
  }

  @Test
  void camposObrigatoriosEValoresInvalidosSaoRecusados() throws Exception {
    for (String field : List.of("accountId", "amount", "frequency", "startDate", "active")) {
      Map<String, Object> body = schedule(bank, "10.00");
      body.remove(field);
      put(goal, body)
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[0].field").value(field))
          .andExpect(responseMatchesContract());
    }
    for (String amount : List.of("0.00", "-1.00", "0.001", "123456789012345678.00")) {
      put(goal, schedule(bank, amount)).andExpect(status().isUnprocessableEntity());
    }
    Map<String, Object> body = schedule(bank, "10.00");
    body.put("frequency", "YEARLY");
    put(goal, body).andExpect(status().isBadRequest());

    assertThat(count("select count(*) from goal_schedules")).isZero();
  }

  @Test
  void cartaoCrediarioInativaEContaAlheiaSaoRecusados() throws Exception {
    long card = goals.api.account(ana, "Cartão", "CREDIT_CARD", 3, 10).get("id").asLong();
    long store = goals.api.account(ana, "Loja", "STORE_CREDIT", null, 10).get("id").asLong();
    long inactive = goals.checking(ana, "Antiga", "100.00");
    goals.api.updateAccount(ana, inactive, Map.of("active", false)).andExpect(status().isOk());
    TestUser bob = new TestUsers(mockMvc, objectMapper).registerAndLogin("bob@example.com");
    long bobBank = goals.checking(bob, "Do Bob", "100.00");

    for (long account : new long[] {card, store}) {
      put(goal, schedule(account, "10.00"))
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[0].field").value("accountId"))
          .andExpect(matchesContract());
    }
    put(goal, schedule(inactive, "10.00"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.code").value("ACCOUNT_INACTIVE"))
        .andExpect(matchesContract());
    put(goal, schedule(bobBank, "10.00"))
        .andExpect(status().isNotFound())
        .andExpect(matchesContract());

    assertThat(count("select count(*) from goal_schedules")).isZero();
    assertThat(count("select count(*) from goal_contributions")).isZero();
  }

  @Test
  void dataPassadaEhRecusadaSoQuandoDefinidaOuAlterada() throws Exception {
    put(goal, goals.scheduleBody(bank, "10.00", "MONTHLY", "2026-11-09", true))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("startDate"))
        .andExpect(matchesContract());
    put(goal, goals.scheduleBody(bank, "10.00", "MONTHLY", "2201-01-01", true))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("startDate"));
    assertThat(count("select count(*) from goal_schedules")).isZero();

    saved(goal, goals.scheduleBody(bank, "10.00", "MONTHLY", TODAY, true));
    clock.set(Instant.parse("2026-11-20T15:00:00Z"));
    ana = goals.relogin(ana);

    Map<String, Object> unchanged = goals.scheduleBody(bank, "20.00", "MONTHLY", TODAY, true);
    unchanged.put("version", 0);
    JsonNode auto = saved(goal, unchanged);
    assertThat(auto.get("amount").asText()).isEqualTo("20.00");
    assertThat(auto.get("nextOccurrence").asText()).isEqualTo("2026-12-10");
    assertThat(goals.current(ana, goal)).isEqualTo("10.00");

    Map<String, Object> changed = goals.scheduleBody(bank, "20.00", "MONTHLY", "2026-11-19", true);
    changed.put("version", auto.get("version").asLong());
    put(goal, changed)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("startDate"));
  }

  @Test
  void execucoesAnterioresAoNovoInicioNaoAparecemNoLastRun() throws Exception {
    saved(goal, schedule(bank, "10.00"));
    Map<String, Object> later = goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-15", true);
    later.put("version", 0);

    JsonNode auto = saved(goal, later);

    assertThat(auto.has("lastRun")).isFalse();
    assertThat(auto.get("nextOccurrence").asText()).isEqualTo("2026-11-15");
  }

  @Test
  void versaoDaAgenda() throws Exception {
    Map<String, Object> body = schedule(bank, "10.00");
    body.put("version", 0);
    put(goal, body)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STALE_VERSION"))
        .andExpect(matchesContract());
    assertThat(count("select count(*) from goal_schedules")).isZero();

    saved(goal, schedule(bank, "10.00"));
    put(goal, schedule(bank, "15.00"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STALE_VERSION"));

    clock.set(Instant.parse("2026-11-10T15:01:00Z"));
    Map<String, Object> update = schedule(bank, "15.00");
    update.put("version", 0);
    JsonNode auto = saved(goal, update);
    assertThat(auto.get("version").asLong()).isEqualTo(1);

    put(goal, update)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STALE_VERSION"));
    assertThat(auto(goal).get("amount").asText()).isEqualTo("15.00");
    // Já havia aporte hoje: editar não debita de novo.
    assertThat(goals.current(ana, goal)).isEqualTo("10.00");
    assertThat(goals.balance(ana, bank)).isEqualTo("90.00");
  }

  @Test
  void situacaoDerivada() throws Exception {
    // Sem saldo inicial: a conta pode ser excluída no fim.
    long bank = goals.checking(ana, "Descartável", "0.00");
    saved(goal, goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", false));
    assertStatus("PAUSED");

    goals.api.updateAccount(ana, bank, Map.of("active", false)).andExpect(status().isOk());
    assertStatus("ACCOUNT_INACTIVE");

    goals.api.updateAccount(ana, bank, Map.of("active", true)).andExpect(status().isOk());
    assertStatus("PAUSED");

    Map<String, Object> resume = goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", true);
    resume.put("version", auto(goal).get("version").asLong());
    saved(goal, resume);
    JsonNode auto = auto(goal);
    assertThat(auto.get("status").asText()).isEqualTo("ACTIVE");
    assertThat(auto.get("nextOccurrence").asText()).isEqualTo("2026-11-12");

    goals
        .api
        .call(ana, HttpMethod.DELETE, "/accounts/" + bank, null)
        .andExpect(status().isNoContent());
    auto = auto(goal);
    assertThat(auto.get("status").asText()).isEqualTo("ACCOUNT_REMOVED");
    assertThat(auto.has("accountId")).isFalse();
    assertThat(auto.has("accountName")).isFalse();
    assertThat(auto.has("nextOccurrence")).isFalse();
  }

  private void assertStatus(String expected) throws Exception {
    JsonNode auto = auto(goal);
    assertThat(auto.get("status").asText()).isEqualTo(expected);
    assertThat(auto.has("nextOccurrence")).isFalse();
  }

  private void setActive(long account, boolean active) throws Exception {
    goals.api.updateAccount(ana, account, Map.of("active", active)).andExpect(status().isOk());
  }

  private Map<String, Object> versioned(long account, boolean active, long version) {
    Map<String, Object> body = goals.scheduleBody(account, "10.00", "DAILY", "2026-11-12", active);
    body.put("version", version);
    return body;
  }

  @Test
  void pausarComAContaInativaEhAceitoEContinuaPausadoAposReativar() throws Exception {
    saved(goal, goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", true));
    setActive(bank, false);

    JsonNode paused = saved(goal, versioned(bank, false, 0));

    assertThat(paused.get("active").asBoolean()).isFalse();
    assertThat(paused.get("status").asText()).isEqualTo("ACCOUNT_INACTIVE");
    setActive(bank, true);
    assertStatus("PAUSED");
  }

  @Test
  void semPausaOAutomaticoRetomaQuandoAContaEReativada() throws Exception {
    saved(goal, goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", true));
    setActive(bank, false);
    assertStatus("ACCOUNT_INACTIVE");

    setActive(bank, true);

    assertThat(auto(goal).get("status").asText()).isEqualTo("ACTIVE");
    assertThat(auto(goal).get("nextOccurrence").asText()).isEqualTo("2026-11-12");
  }

  @Test
  void comAContaInativaSoAPausaNaMesmaContaEhAceita() throws Exception {
    long other = goals.checking(ana, "Antiga", "100.00");
    saved(goal, goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", true));
    setActive(bank, false);
    setActive(other, false);

    // Manter ligado, trocar para outra conta inativa ou criar já pausado continuam recusados.
    long fresh = goals.goalId(ana, "Carro", "5000.00", null);
    Map<String, Object> create = goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", false);
    for (ResultActions refused :
        List.of(
            put(goal, versioned(bank, true, 0)),
            put(goal, versioned(other, false, 0)),
            put(fresh, create))) {
      refused
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.code").value("ACCOUNT_INACTIVE"));
    }
    assertThat(auto(goal).get("accountId").asLong()).isEqualTo(bank);
    assertThat(auto(goal).get("active").asBoolean()).isTrue();
    assertThat(auto(goal).get("version").asLong()).isZero();
  }

  @Test
  void resgateVaiParaAContaDoAutomaticoAtivoOuPausado() throws Exception {
    long other = goals.cash(ana, "Carteira", "50.00");
    goals.contributeOk(ana, goal, other, "50.00");
    saved(goal, schedule(bank, "30.00"));

    goals
        .contribute(ana, goal, other, "-10.00")
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("accountId"))
        .andExpect(
            jsonPath("$.errors[0].message")
                .value("Esta meta tem aporte automático: o resgate vai para a conta Itaú."))
        .andExpect(matchesContract());
    goals.contributeOk(ana, goal, bank, "-10.00");
    // Aportes continuam livres.
    goals.contributeOk(ana, goal, bank, "1.00");

    Map<String, Object> pause = goals.scheduleBody(bank, "30.00", "DAILY", TODAY, false);
    pause.put("version", auto(goal).get("version").asLong());
    saved(goal, pause);
    goals.contribute(ana, goal, other, "-10.00").andExpect(status().isUnprocessableEntity());
    goals.contributeOk(ana, goal, bank, "-10.00");

    goals.api.updateAccount(ana, bank, Map.of("active", false)).andExpect(status().isOk());
    goals.contributeOk(ana, goal, other, "-10.00");
    goals.api.updateAccount(ana, bank, Map.of("active", true)).andExpect(status().isOk());
    goals.contribute(ana, goal, other, "-10.00").andExpect(status().isUnprocessableEntity());

    removeSchedule(ana, goal).andExpect(status().isNoContent()).andExpect(matchesContract());
    goals.contributeOk(ana, goal, other, "-10.00");
  }

  @Test
  void semAutomaticoOuComContaRemovidaODestinoEhLivre() throws Exception {
    long other = goals.cash(ana, "Carteira", "50.00");
    goals.contributeOk(ana, goal, other, "20.00");
    goals.contributeOk(ana, goal, other, "-5.00");

    long doomed = goals.checking(ana, "Descartável", "0.00");
    saved(goal, goals.scheduleBody(doomed, "10.00", "DAILY", "2026-11-12", true));
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/accounts/" + doomed, null)
        .andExpect(status().isNoContent());

    goals.contributeOk(ana, goal, other, "-5.00");
    goals.contributeOk(ana, goal, bank, "-5.00");
  }

  @Test
  void removerEhPermitidoEmMetaConcluidaEMantemAsExecucoes() throws Exception {
    saved(goal, schedule(bank, "30.00"));
    patchStatus(goal, "COMPLETED").andExpect(status().isOk());

    removeSchedule(ana, goal).andExpect(status().isNoContent());

    assertThat(goals.goalOf(ana, goal).has("autoContribution")).isFalse();
    assertThat(count("select count(*) from goal_schedules")).isZero();
    assertThat(count("select count(*) from goal_schedule_runs")).isEqualTo(1);
    removeSchedule(ana, goal).andExpect(status().isNotFound()).andExpect(matchesContract());
  }

  @Test
  void ligarEmMetaNaoAtivaEhRecusado() throws Exception {
    patchStatus(goal, "ARCHIVED").andExpect(status().isOk());

    put(goal, schedule(bank, "30.00"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("active"))
        .andExpect(matchesContract());
    assertThat(count("select count(*) from goal_schedules")).isZero();

    saved(goal, goals.scheduleBody(bank, "30.00", "DAILY", TODAY, false));
    assertThat(goals.balance(ana, bank)).isEqualTo("100.00");
  }

  @Test
  void concluirOuArquivarDesligaEReativarNaoReliga() throws Exception {
    for (String finished : List.of("COMPLETED", "ARCHIVED")) {
      long id = goals.goalId(ana, "Meta " + finished, "100.00", null);
      saved(id, goals.scheduleBody(bank, "5.00", "DAILY", "2026-11-12", true));

      JsonNode patched =
          goals.api.json(
              patchStatus(id, finished).andExpect(status().isOk()).andExpect(matchesContract()));
      assertThat(patched.get("autoContribution").get("active").asBoolean()).isFalse();
      assertThat(patched.get("autoContribution").get("status").asText()).isEqualTo("PAUSED");

      JsonNode reactivated = goals.api.json(patchStatus(id, "ACTIVE").andExpect(status().isOk()));
      assertThat(reactivated.get("autoContribution").get("active").asBoolean()).isFalse();
      assertThat(auto(id).get("active").asBoolean()).isFalse();
    }
  }

  @Test
  void excluirAMetaRemoveAAgenda() throws Exception {
    saved(goal, goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", true));

    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal, null)
        .andExpect(status().isNoContent());

    assertThat(count("select count(*) from goal_schedules")).isZero();
    put(goal, schedule(bank, "10.00")).andExpect(status().isNotFound());
    removeSchedule(ana, goal).andExpect(status().isNotFound());
  }

  @Test
  void outroUsuarioNaoGravaNemRemove() throws Exception {
    saved(goal, goals.scheduleBody(bank, "10.00", "DAILY", "2026-11-12", true));
    TestUser bob = new TestUsers(mockMvc, objectMapper).registerAndLogin("bob@example.com");
    long bobBank = goals.checking(bob, "Do Bob", "100.00");

    Map<String, Object> body = goals.scheduleBody(bobBank, "99.00", "DAILY", TODAY, true);
    body.put("userId", ana.id());
    body.put("version", 0);
    // O userId extra foge do contrato de propósito: só a resposta é validada.
    goals
        .putSchedule(bob, goal, body)
        .andExpect(status().isNotFound())
        .andExpect(responseMatchesContract());
    removeSchedule(bob, goal).andExpect(status().isNotFound()).andExpect(matchesContract());

    assertThat(auto(goal).get("amount").asText()).isEqualTo("10.00");
    assertThat(auto(goal).get("accountId").asLong()).isEqualTo(bank);
    assertThat(goals.api.get(bob, "/goals").get("items")).isEmpty();
    assertThat(goals.balance(bob, bobBank)).isEqualTo("100.00");
  }

  @Test
  void listaTrazOAutomaticoDeCadaMeta() throws Exception {
    long second = goals.goalId(ana, "Carro", "5000.00", null);
    long without = goals.goalId(ana, "Sem agenda", "5000.00", null);
    long cash = goals.cash(ana, "Carteira", "50.00");
    saved(goal, schedule(bank, "10.00"));
    saved(second, schedule(cash, "60.00"));

    assertThat(auto(goal).get("accountName").asText()).isEqualTo("Itaú");
    assertThat(auto(goal).get("lastRun").get("result").asText()).isEqualTo("EXECUTED");
    assertThat(auto(second).get("accountName").asText()).isEqualTo("Carteira");
    assertThat(auto(second).get("lastRun").get("result").asText())
        .isEqualTo("INSUFFICIENT_BALANCE");
    assertThat(goals.goalOf(ana, without).has("autoContribution")).isFalse();

    Map<String, Object> created = new LinkedHashMap<>();
    created.put("name", "Nova");
    created.put("targetAmount", "10.00");
    goals
        .api
        .call(ana, HttpMethod.POST, "/goals", created)
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.autoContribution").doesNotExist())
        .andExpect(matchesContract());
  }
}
