package com.jvtech.gefinc.goal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

/** O job horário do aporte automático. Horários em UTC; São Paulo é UTC-3. */
@ExtendWith(OutputCaptureExtension.class)
class GoalAutoContributionJobIT extends IntegrationTestBase {

  private static final String TODAY = "2026-11-10";
  private static final String TOMORROW = "2026-11-11";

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

  private void at(String instant) throws Exception {
    clock.set(Instant.parse(instant));
    ana = goals.relogin(ana);
  }

  private JsonNode schedule(
      long goalId, long account, String amount, String frequency, String start) throws Exception {
    return goals.api.json(
        goals
            .putSchedule(ana, goalId, goals.scheduleBody(account, amount, frequency, start, true))
            .andExpect(status().isOk()));
  }

  private void fund(long account, String amount, String date) throws Exception {
    goals
        .api
        .call(
            ana, HttpMethod.POST, "/transfers", goals.api.transferBody(rich, account, amount, date))
        .andExpect(status().isCreated());
  }

  private void pendingIncome(long account, String amount, String dueDate) throws Exception {
    goals.api.createGroup(
        ana,
        goals.api.variableBody(
            "Salário", amount, account, goals.api.category(ana, "Salário"), "2026-11-01", dueDate));
  }

  private int count(String sql, Object... args) {
    return jdbc.queryForObject(sql, Integer.class, args);
  }

  private int movements() {
    return count("select count(*) from goal_contributions");
  }

  private List<String> runs(long goalId) {
    return jdbc.queryForList(
        "select occurrence_date::text || ' ' || result from goal_schedule_runs"
            + " where goal_id = ? order by occurrence_date",
        String.class,
        goalId);
  }

  private static List<Integer> race(List<Callable<Integer>> tasks) throws Exception {
    ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
    try {
      CountDownLatch ready = new CountDownLatch(tasks.size());
      CountDownLatch go = new CountDownLatch(1);
      List<Future<Integer>> futures = new ArrayList<>();
      for (Callable<Integer> task : tasks) {
        futures.add(
            pool.submit(
                () -> {
                  ready.countDown();
                  go.await();
                  return task.call();
                }));
      }
      ready.await();
      go.countDown();
      List<Integer> results = new ArrayList<>();
      for (Future<Integer> future : futures) {
        results.add(future.get(90, TimeUnit.SECONDS));
      }
      return results;
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void semSaldoTentaDeNovoNoMesmoDia() throws Exception {
    schedule(goal, bank, "30.00", "DAILY", TODAY);
    assertThat(job.runDue()).isZero();
    assertThat(runs(goal)).containsExactly(TODAY + " INSUFFICIENT_BALANCE");

    fund(bank, "30.00", TODAY);
    at("2026-11-10T18:05:00Z");

    assertThat(job.runDue()).isEqualTo(1);
    assertThat(runs(goal)).containsExactly(TODAY + " EXECUTED");
    assertThat(goals.current(ana, goal)).isEqualTo("30.00");
    assertThat(goals.balance(ana, bank)).isEqualTo("0.00");
    assertThat(job.runDue()).isZero();
    assertThat(movements()).isEqualTo(1);
  }

  /** Cobre a exceção do Princípio III: a busca do job alcança todos, o resto é só do dono. */
  @Test
  void agendasDeDoisUsuariosDebitamSoAContaDoDono() throws Exception {
    TestUser bob = new TestUsers(mockMvc, objectMapper).registerAndLogin("bob@example.com");
    long bobBank = goals.checking(bob, "Nubank", "50.00");
    long bobEmpty = goals.checking(bob, "Vazia", "10.00");
    long bobGoal = goals.goalId(bob, "Carro", "5000.00", null);
    long bobShort = goals.goalId(bob, "Moto", "5000.00", null);
    fund(bank, "100.00", TODAY);
    schedule(goal, bank, "30.00", "DAILY", TOMORROW);
    goals
        .putSchedule(bob, bobGoal, goals.scheduleBody(bobBank, "20.00", "DAILY", TOMORROW, true))
        .andExpect(status().isOk());
    // Só o saldo de outro usuário cobriria este aporte.
    goals
        .putSchedule(bob, bobShort, goals.scheduleBody(bobEmpty, "15.00", "DAILY", TOMORROW, true))
        .andExpect(status().isOk());
    at("2026-11-11T13:05:00Z");
    bob = goals.relogin(bob);

    assertThat(job.runDue()).isEqualTo(2);

    assertThat(
            jdbc.queryForList(
                "select concat_ws('|', user_id, goal_id, account_id, amount)"
                    + " from goal_contributions",
                String.class))
        .containsExactlyInAnyOrder(
            ana.id() + "|" + goal + "|" + bank + "|30.00",
            bob.id() + "|" + bobGoal + "|" + bobBank + "|20.00");
    assertThat(
            jdbc.queryForList(
                "select concat_ws('|', r.user_id, r.goal_id, r.result, c.user_id, c.goal_id)"
                    + " from goal_schedule_runs r"
                    + " left join goal_contributions c on c.id = r.contribution_id",
                String.class))
        .containsExactlyInAnyOrder(
            ana.id() + "|" + goal + "|EXECUTED|" + ana.id() + "|" + goal,
            bob.id() + "|" + bobGoal + "|EXECUTED|" + bob.id() + "|" + bobGoal,
            bob.id() + "|" + bobShort + "|INSUFFICIENT_BALANCE");
    assertThat(goals.balance(ana, bank)).isEqualTo("70.00");
    assertThat(goals.balance(ana, rich)).isEqualTo("9900.00");
    assertThat(goals.balance(bob, bobBank)).isEqualTo("30.00");
    assertThat(goals.balance(bob, bobEmpty)).isEqualTo("10.00");
    assertThat(goals.current(ana, goal)).isEqualTo("30.00");
    assertThat(goals.current(bob, bobGoal)).isEqualTo("20.00");
    assertThat(goals.current(bob, bobShort)).isEqualTo("0.00");
  }

  @Test
  void saldoDepoisDasVinteETresECincoNaoEhUsadoENaoAcumula() throws Exception {
    schedule(goal, bank, "30.00", "WEEKLY", TODAY);
    at("2026-11-11T02:05:00Z"); // 23:05 do dia 10
    assertThat(job.runDue()).isZero();

    at("2026-11-11T02:30:00Z");
    fund(bank, "100.00", TODAY);
    at("2026-11-11T03:05:00Z"); // 00:05 do dia 11
    assertThat(job.runDue()).isZero();
    assertThat(runs(goal)).containsExactly(TODAY + " INSUFFICIENT_BALANCE");
    assertThat(movements()).isZero();

    at("2026-11-17T03:05:00Z");
    assertThat(job.runDue()).isEqualTo(1);
    assertThat(goals.current(ana, goal)).isEqualTo("30.00");
    assertThat(goals.balance(ana, bank)).isEqualTo("70.00");
  }

  @Test
  void duasDaManhaEmUtcAindaEhODiaAnteriorEmSaoPaulo() throws Exception {
    fund(bank, "100.00", TODAY);
    schedule(goal, bank, "30.00", "DAILY", TOMORROW);

    at("2026-11-11T02:00:00Z");
    assertThat(job.runDue()).isZero();
    assertThat(runs(goal)).isEmpty();

    at("2026-11-11T03:05:00Z");
    assertThat(job.runDue()).isEqualTo(1);
    assertThat(runs(goal)).containsExactly(TOMORROW + " EXECUTED");
    assertThat(
            jdbc.queryForObject(
                "select contribution_date::text from goal_contributions", String.class))
        .isEqualTo(TOMORROW);
  }

  @Test
  void acimaDoAlvoExecutaEOStatusNaoMuda() throws Exception {
    long small = goals.goalId(ana, "Pequena", "10.00", "10.00");
    fund(bank, "30.00", TODAY);
    schedule(small, bank, "30.00", "DAILY", TOMORROW);
    at("2026-11-11T15:05:00Z");

    assertThat(job.runDue()).isEqualTo(1);

    assertThat(goals.current(ana, small)).isEqualTo("40.00");
    assertThat(goals.goalOf(ana, small).get("status").asText()).isEqualTo("ACTIVE");
  }

  @Test
  void excluirOAporteOuRecriarAAgendaNaoDebitaDeNovo() throws Exception {
    fund(bank, "100.00", TODAY);
    schedule(goal, bank, "30.00", "DAILY", TODAY);
    long movement = goals.contributions(ana, goal).get(0).get("id").asLong();
    goals.removeContribution(ana, goal, movement).andExpect(status().isNoContent());

    assertThat(job.runDue()).isZero();
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal + "/auto-contribution", null)
        .andExpect(status().isNoContent());
    JsonNode recreated = schedule(goal, bank, "40.00", "DAILY", TODAY);

    assertThat(recreated.get("autoContribution").get("lastRun").get("result").asText())
        .isEqualTo("EXECUTED");
    assertThat(recreated.get("autoContribution").get("nextOccurrence").asText())
        .isEqualTo(TOMORROW);
    assertThat(job.runDue()).isZero();
    assertThat(movements()).isZero();
    assertThat(goals.balance(ana, bank)).isEqualTo("100.00");
  }

  @Test
  void receitaVencidaHojeEhLiquidadaAntesDoAporte() throws Exception {
    pendingIncome(bank, "30.00", TOMORROW);
    schedule(goal, bank, "30.00", "DAILY", TOMORROW);
    at("2026-11-11T15:05:00Z");

    assertThat(job.runDue()).isEqualTo(1);
    assertThat(goals.balance(ana, bank)).isEqualTo("0.00");
  }

  @Test
  void usuarioSuspensoNaoGravaNada() throws Exception {
    pendingIncome(bank, "30.00", TOMORROW);
    schedule(goal, bank, "30.00", "DAILY", TOMORROW);
    clock.set(Instant.parse("2026-11-11T15:05:00Z"));
    jdbc.update("update users set suspended_at = now() where id = ?", ana.id());

    assertThat(job.runDue()).isZero();

    assertNothingWritten();
  }

  @Test
  void usuarioComExclusaoPendenteNaoGravaNada() throws Exception {
    pendingIncome(bank, "30.00", TOMORROW);
    schedule(goal, bank, "30.00", "DAILY", TOMORROW);
    at("2026-11-11T15:05:00Z");
    mockMvc
        .perform(
            post("/auth/account-deletion")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("password", TestUsers.PASSWORD))))
        .andExpect(status().is2xxSuccessful());

    assertThat(job.runDue()).isZero();

    assertNothingWritten();
  }

  private void assertNothingWritten() {
    assertThat(movements()).isZero();
    assertThat(count("select count(*) from goal_schedule_runs")).isZero();
    assertThat(count("select count(*) from transactions where status = 'PENDING'")).isEqualTo(1);
  }

  @Test
  void contaReativadaRetoma() throws Exception {
    fund(bank, "100.00", TODAY);
    schedule(goal, bank, "30.00", "DAILY", TOMORROW);
    goals.api.updateAccount(ana, bank, Map.of("active", false)).andExpect(status().isOk());
    at("2026-11-11T13:05:00Z");

    assertThat(job.runDue()).isZero();
    assertThat(runs(goal)).isEmpty();

    goals.api.updateAccount(ana, bank, Map.of("active", true)).andExpect(status().isOk());
    assertThat(job.runDue()).isEqualTo(1);
  }

  @Test
  void pausadoEContaRemovidaNaoExecutam() throws Exception {
    long other = goals.goalId(ana, "Outra", "100.00", null);
    fund(bank, "100.00", TODAY);
    goals
        .putSchedule(ana, goal, goals.scheduleBody(bank, "30.00", "DAILY", TOMORROW, false))
        .andExpect(status().isOk());
    long doomed = goals.checking(ana, "Descartável", "0.00");
    schedule(other, doomed, "30.00", "DAILY", TOMORROW);
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/accounts/" + doomed, null)
        .andExpect(status().isNoContent());
    at("2026-11-11T13:05:00Z");

    assertThat(job.runDue()).isZero();
    assertThat(count("select count(*) from goal_schedule_runs")).isZero();
  }

  @Test
  void falhaDeUmaMetaNaoAfetaAsOutrasNemExpoeDadosNoLog(CapturedOutput output) throws Exception {
    long broken = goals.goalId(ana, "Segredo absoluto", "100.00", null);
    long healthy = goals.goalId(ana, "Carro", "100.00", null);
    fund(bank, "100.00", TODAY);
    schedule(broken, bank, "31.37", "DAILY", TOMORROW);
    schedule(healthy, bank, "30.00", "DAILY", TOMORROW);
    jdbc.execute(
        "create function fail_goal() returns trigger language plpgsql as $$ begin"
            + " if new.goal_id = "
            + broken
            + " then raise exception 'boom %', new.amount; end if; return new; end $$");
    jdbc.execute(
        "create trigger trg_fail_goal before insert on goal_contributions"
            + " for each row execute function fail_goal()");
    try {
      at("2026-11-11T13:05:00Z");
      String before = output.getAll();

      assertThat(job.runDue()).isEqualTo(1);

      String logged = output.getAll().substring(before.length());
      assertThat(runs(healthy)).containsExactly(TOMORROW + " EXECUTED");
      assertThat(runs(broken)).isEmpty();
      assertThat(logged)
          .contains("goalId=" + broken)
          .contains("userId=" + ana.id())
          .doesNotContain("Segredo absoluto");
      assertThat(
              logged
                  .lines()
                  .filter(line -> line.contains(GoalAutoContributionJob.class.getSimpleName())))
          .isNotEmpty()
          .allSatisfy(line -> assertThat(line).doesNotContain("31.37").doesNotContain("boom"));
    } finally {
      jdbc.execute("drop trigger trg_fail_goal on goal_contributions");
      jdbc.execute("drop function fail_goal()");
    }
  }

  @Test
  void execucoesSimultaneasDebitamUmaVez() throws Exception {
    fund(bank, "100.00", TODAY);
    schedule(goal, bank, "30.00", "DAILY", TOMORROW);
    at("2026-11-11T13:05:00Z");

    Callable<Integer> run = job::runDue;
    List<Integer> executed = race(List.of(run, run, run, run, run, run));

    assertThat(executed.stream().mapToInt(Integer::intValue).sum()).isEqualTo(1);
    assertThat(movements()).isEqualTo(1);
    assertThat(goals.balance(ana, bank)).isEqualTo("70.00");
  }

  @Test
  void aporteManualContraAutomaticoComSaldoParaUmSo() throws Exception {
    for (int round = 0; round < 6; round++) {
      long account = goals.checking(ana, "Rodada " + round, "0.00");
      long target = goals.goalId(ana, "Meta " + round, "100.00", null);
      schedule(target, account, "30.00", "DAILY", TODAY);
      fund(account, "30.00", TODAY);

      race(
          List.of(
              () -> job.runDue(),
              () ->
                  goals
                      .contribute(ana, target, account, "30.00")
                      .andReturn()
                      .getResponse()
                      .getStatus()));

      assertThat(count("select count(*) from goal_contributions where account_id = ?", account))
          .isEqualTo(1);
      assertThat(goals.balance(ana, account)).isEqualTo("0.00");
    }
  }

  @Test
  void gravarRemoverEExcluirContaConcorrendoComOJobSemDeadlock(CapturedOutput output)
      throws Exception {
    for (int round = 0; round < 8; round++) {
      // Sem saldo inicial a conta é excluível; com saldo, o job aporta.
      long account = goals.checking(ana, "Conta " + round, round % 2 == 0 ? "0.00" : "100.00");
      long target = goals.goalId(ana, "Meta " + round, "100.00", null);
      schedule(target, account, "10.00", "DAILY", TOMORROW);
      String day = clock.instant().toString();
      at("2026-11-11T13:05:00Z");

      Map<String, Object> update = goals.scheduleBody(account, "20.00", "DAILY", TOMORROW, true);
      update.put("version", 0);
      List<Integer> results =
          race(
              List.of(
                  () -> {
                    job.runDue();
                    return 0;
                  },
                  () ->
                      goals.putSchedule(ana, target, update).andReturn().getResponse().getStatus(),
                  () ->
                      goals
                          .api
                          .call(
                              ana,
                              HttpMethod.DELETE,
                              "/goals/" + target + "/auto-contribution",
                              null)
                          .andReturn()
                          .getResponse()
                          .getStatus(),
                  () ->
                      goals
                          .api
                          .call(ana, HttpMethod.DELETE, "/accounts/" + account, null)
                          .andReturn()
                          .getResponse()
                          .getStatus()));

      assertThat(results.get(1)).isIn(200, 404, 409);
      assertThat(results.get(2)).isIn(204, 404);
      assertThat(results.get(3)).isIn(204, 409);
      assertThat(count("select count(*) from goal_contributions where goal_id = ?", target))
          .isLessThanOrEqualTo(1);
      at(day);
    }
    assertThat(output.getAll())
        .doesNotContain("deadlock detected")
        .doesNotContain("Falha no aporte automático");
  }
}
