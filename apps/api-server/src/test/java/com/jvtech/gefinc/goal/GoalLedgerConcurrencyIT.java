package com.jvtech.gefinc.goal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

/** Operações de meta simultâneas: sem deadlock, sem saldo negativo e sem débito duplo. */
class GoalLedgerConcurrencyIT extends IntegrationTestBase {

  private GoalSupport goals;
  private TestUser ana;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
  }

  private int contribute(long goal, long account, String amount) throws Exception {
    return goals.contribute(ana, goal, account, amount).andReturn().getResponse().getStatus();
  }

  private int remove(long goal, long contribution) throws Exception {
    return mockMvc
        .perform(
            delete("/goals/" + goal + "/contributions/" + contribution)
                .header(HttpHeaders.AUTHORIZATION, ana.bearer()))
        .andReturn()
        .getResponse()
        .getStatus();
  }

  private int transfer(long from, long to, String amount) throws Exception {
    return mockMvc
        .perform(
            post("/transfers")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        goals.api.transferBody(from, to, amount, "2026-11-10"))))
        .andReturn()
        .getResponse()
        .getStatus();
  }

  private static List<Integer> run(List<Callable<Integer>> tasks) throws Exception {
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
      List<Integer> statuses = new ArrayList<>();
      for (Future<Integer> future : futures) {
        statuses.add(future.get(90, TimeUnit.SECONDS));
      }
      return statuses;
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void aportesSimultaneosNaMesmaContaEmMetasDiferentesNuncaDeixamEstarNegativa() throws Exception {
    long account = goals.checking(ana, "Itaú", "100.00");
    long g1 = goals.goalId(ana, "Meta 1", "1000.00", null);
    long g2 = goals.goalId(ana, "Meta 2", "1000.00", null);
    long g3 = goals.goalId(ana, "Meta 3", "1000.00", null);
    List<Callable<Integer>> tasks = new ArrayList<>();
    for (long goal : new long[] {g1, g2, g3, g1, g2, g3}) {
      tasks.add(() -> contribute(goal, account, "30.00"));
    }

    List<Integer> statuses = run(tasks);

    assertThat(statuses.stream().filter(s -> s == 201).count()).isEqualTo(3);
    assertThat(statuses.stream().filter(s -> s == 409).count()).isEqualTo(3);
    assertThat(goals.balance(ana, account)).isEqualTo("10.00");
    assertThat(jdbc.queryForObject("select count(*) from goal_contributions", Integer.class))
        .isEqualTo(3);
  }

  @Test
  void aporteContraExclusaoDaContaNuncaDeixaLinhaOrfa() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "1000.00");
    int deleted = 0;
    int used = 0;
    for (int round = 0; round < 8; round++) {
      long victim = goals.checking(ana, "Descartável " + round, "100.00");

      List<Integer> statuses =
          run(
              List.<Callable<Integer>>of(
                  () -> contribute(goal, victim, "10.00"),
                  () ->
                      mockMvc
                          .perform(
                              delete("/accounts/" + victim)
                                  .header(HttpHeaders.AUTHORIZATION, ana.bearer()))
                          .andReturn()
                          .getResponse()
                          .getStatus()));

      Integer rows =
          jdbc.queryForObject(
              "select count(*) from goal_contributions where account_id = ?",
              Integer.class,
              victim);
      Integer accounts =
          jdbc.queryForObject("select count(*) from accounts where id = ?", Integer.class, victim);
      if (statuses.get(0) == 201) {
        assertThat(statuses.get(1)).isEqualTo(409);
        assertThat(rows).isEqualTo(1);
        assertThat(accounts).isEqualTo(1);
        used++;
      } else {
        assertThat(statuses.get(0)).isEqualTo(404);
        assertThat(statuses.get(1)).isEqualTo(204);
        assertThat(rows).isZero();
        assertThat(accounts).isZero();
        deleted++;
      }
    }
    assertThat(used + deleted).isEqualTo(8);
    assertThat(
            jdbc.queryForObject(
                "select count(*) from goal_contributions c where c.account_id is not null"
                    + " and not exists (select 1 from accounts a where a.id = c.account_id)",
                Integer.class))
        .isZero();
  }

  @Test
  void aportesETransferenciasEmSentidosOpostosNaoEntramEmDeadlockESomaSeConserva()
      throws Exception {
    long a = goals.checking(ana, "A", "1000.00");
    long b = goals.cash(ana, "B", "1000.00");
    long g1 = goals.goalId(ana, "Meta 1", "9000.00", null);
    long g2 = goals.goalId(ana, "Meta 2", "9000.00", null);
    List<Callable<Integer>> tasks = new ArrayList<>();
    for (int i = 0; i < 6; i++) {
      tasks.add(() -> contribute(g1, a, "10.00"));
      tasks.add(() -> contribute(g2, b, "10.00"));
      tasks.add(() -> transfer(a, b, "5.00"));
      tasks.add(() -> transfer(b, a, "3.00"));
    }

    List<Integer> statuses = run(tasks);

    assertThat(statuses).hasSize(24).containsOnly(201);
    // 2000 de saldos iniciais: contas mais metas somam o mesmo depois de tudo.
    BigDecimal accountsTotal = new BigDecimal(goals.total(ana));
    BigDecimal goalsTotal =
        new BigDecimal(goals.current(ana, g1)).add(new BigDecimal(goals.current(ana, g2)));
    assertThat(accountsTotal.add(goalsTotal)).isEqualByComparingTo("2000.00");
    assertThat(goalsTotal).isEqualByComparingTo("120.00");
  }

  @Test
  void doisDeletesDoMesmoAporteSoUmValeEOutroRespondeNaoEncontrado() throws Exception {
    long account = goals.checking(ana, "Itaú", "1000.00");
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long contribution = goals.contributeOk(ana, goal, account, "400.00").get("id").asLong();

    List<Integer> statuses =
        run(
            List.<Callable<Integer>>of(
                () -> remove(goal, contribution), () -> remove(goal, contribution)));

    assertThat(statuses).containsExactlyInAnyOrder(204, 404);
    assertThat(goals.balance(ana, account)).isEqualTo("1000.00");
    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
  }

  @Test
  void excluirAporteContraResgateDaMesmaMetaNuncaDeixaOTotalNegativo() throws Exception {
    long account = goals.checking(ana, "Itaú", "1000.00");
    long other = goals.cash(ana, "Carteira", "0.00");
    for (int round = 0; round < 6; round++) {
      long goal = goals.goalId(ana, "Meta " + round, "5000.00", null);
      long contribution = goals.contributeOk(ana, goal, account, "100.00").get("id").asLong();

      List<Integer> statuses =
          run(
              List.<Callable<Integer>>of(
                  () -> remove(goal, contribution), () -> contribute(goal, other, "-100.00")));

      // Só um dos dois pode valer: o outro encontraria a meta zerada ou o aporte já desfeito.
      boolean deleteWon = statuses.get(0) == 204;
      boolean withdrawWon = statuses.get(1) == 201;
      assertThat(deleteWon ^ withdrawWon).as("round %s: %s", round, statuses).isTrue();
      assertThat(statuses.get(deleteWon ? 1 : 0)).isIn(409, 422, 404);
      BigDecimal total = new BigDecimal(goals.current(ana, goal));
      assertThat(total).isEqualByComparingTo("0.00");
      JsonNode rows = goals.contributions(ana, goal);
      BigDecimal sum = BigDecimal.ZERO;
      for (JsonNode row : rows) {
        sum = sum.add(new BigDecimal(row.get("amount").asText()));
      }
      assertThat(sum).isEqualByComparingTo(total);
    }
    // O dinheiro nunca some: contas mais metas continuam somando 1000.
    assertThat(
            new BigDecimal(goals.total(ana))
                .add(new BigDecimal(goals.api.get(ana, "/goals").get("totalSaved").asText())))
        .isEqualByComparingTo("1000.00");
  }
}
