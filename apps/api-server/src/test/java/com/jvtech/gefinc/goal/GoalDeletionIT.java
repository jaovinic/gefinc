package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.admin.audit.ActorKind;
import com.jvtech.gefinc.admin.deletion.AccountErasureService;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import com.jvtech.gefinc.user.UserRepository;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

/** Excluir meta e conta sem perder histórico nem dinheiro; prazo no passado. */
class GoalDeletionIT extends IntegrationTestBase {

  @Autowired private AccountErasureService erasure;
  @Autowired private UserRepository usersRepo;

  private GoalSupport goals;
  private TestUser ana;
  private long itau;
  private long wallet;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    itau = goals.checking(ana, "Itaú", "1000.00");
    wallet = goals.cash(ana, "Carteira", "0.00");
  }

  @Test
  void metaComDinheiroNaoEExcluida() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    goals.contributeOk(ana, goal, itau, "300.00");

    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal, null)
        .andExpect(status().isConflict())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("GOAL_HAS_BALANCE"))
        .andExpect(jsonPath("$.currentAmount").value("300.00"));

    assertThat(goals.current(ana, goal)).isEqualTo("300.00");
    assertThat(goals.balance(ana, itau)).isEqualTo("700.00");
  }

  @Test
  void metaConcluidaComDinheiroPedeParaReativarAntesDeResgatar() throws Exception {
    JsonNode created = goals.goal(ana, "Viagem", "100.00", "100.00");
    goals
        .api
        .call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + created.get("id").asLong(),
            Map.of("version", created.get("version").asLong(), "status", "COMPLETED"))
        .andExpect(status().isOk());

    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + created.get("id").asLong(), null)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("GOAL_HAS_BALANCE"))
        .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("Reative")));
  }

  @Test
  void exclusaoLogicaPreservaSaldosAtuaisEPassadosEEscondeAMeta() throws Exception {
    clock.set(Instant.parse("2026-10-05T15:00:00Z"));
    ana = goals.relogin(ana);
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    goals.contributeOk(ana, goal, itau, "100.00");
    clock.set(Instant.parse("2026-11-10T15:00:00Z"));
    ana = goals.relogin(ana);
    goals.contributeOk(ana, goal, wallet, "-100.00");

    // Meta zerada: o aporte saiu do Itaú e o resgate entrou na Carteira.
    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
    String itauBefore = goals.balance(ana, itau);
    String walletBefore = goals.balance(ana, wallet);
    String totalBefore = goals.total(ana);
    String pastBefore = goals.api.get(ana, "/cashflow/daily?month=2026-10").toString();
    assertThat(itauBefore).isEqualTo("900.00");
    assertThat(walletBefore).isEqualTo("100.00");

    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal, null)
        .andExpect(status().isNoContent());

    assertThat(goals.api.get(ana, "/goals").get("items")).isEmpty();
    assertThat(goals.api.get(ana, "/goals").get("activeCount").asInt()).isZero();
    goals
        .api
        .call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.goalsSummary.activeCount").value(0));
    goals
        .api
        .call(ana, HttpMethod.GET, "/goals/" + goal + "/contributions", null)
        .andExpect(status().isNotFound());
    goals.contribute(ana, goal, itau, "1.00").andExpect(status().isNotFound());
    goals
        .api
        .call(ana, HttpMethod.PATCH, "/goals/" + goal, Map.of("version", 0, "name", "X"))
        .andExpect(status().isNotFound());
    goals.api.call(ana, HttpMethod.DELETE, "/goals/" + goal, null).andExpect(status().isNotFound());

    assertThat(goals.balance(ana, itau)).isEqualTo(itauBefore);
    assertThat(goals.balance(ana, wallet)).isEqualTo(walletBefore);
    assertThat(goals.total(ana)).isEqualTo(totalBefore);
    assertThat(goals.api.get(ana, "/cashflow/daily?month=2026-10").toString())
        .isEqualTo(pastBefore);
    assertThat(
            jdbc.queryForObject(
                "select count(*) from financial_goals where id = ? and deleted_at is not null",
                Integer.class,
                goal))
        .isEqualTo(1);
    assertThat(
            jdbc.queryForObject(
                "select count(*) from goal_contributions where goal_id = ?", Integer.class, goal))
        .isEqualTo(2);
  }

  @Test
  void contaQueMovimentouMetaNaoEExcluidaMasPodeSerInativada() throws Exception {
    long other = goals.checking(ana, "Sem uso", "0.00");
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    goals.contributeOk(ana, goal, itau, "100.00");
    goals.contributeOk(ana, goal, itau, "-100.00");

    goals
        .api
        .call(ana, HttpMethod.GET, "/accounts/" + itau + "/usage", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.canDelete").value(false))
        .andExpect(jsonPath("$.goalMovementCount").value(2));
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/accounts/" + itau, null)
        .andExpect(status().isConflict())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("ACCOUNT_IN_USE"))
        .andExpect(jsonPath("$.goalMovementCount").value(2))
        .andExpect(
            jsonPath("$.detail")
                .value(org.hamcrest.Matchers.containsString("movimentações de meta")));
    goals
        .api
        .call(ana, HttpMethod.GET, "/accounts/" + other + "/usage", null)
        .andExpect(jsonPath("$.goalMovementCount").value(0));

    // Excluir a meta (zerada) não libera a conta: o histórico de saldos continua nela.
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal, null)
        .andExpect(status().isNoContent());
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/accounts/" + itau, null)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ACCOUNT_IN_USE"));
    goals.api.updateAccount(ana, itau, Map.of("active", false)).andExpect(status().isOk());
  }

  @Test
  void exclusaoDoUsuarioContinuaEmCascataComLinhasDeConta() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "50.00");
    goals.contributeOk(ana, goal, itau, "100.00");
    goals.contributeOk(ana, goal, wallet, "-20.00");

    erasure.erase(
        usersRepo.findById(ana.id()).orElseThrow(), null, ActorKind.SYSTEM, null, "Teste metas");

    assertThat(
            jdbc.queryForObject(
                "select count(*) from goal_contributions where user_id = ?",
                Integer.class,
                ana.id()))
        .isZero();
    assertThat(
            jdbc.queryForObject(
                "select count(*) from financial_goals where user_id = ?", Integer.class, ana.id()))
        .isZero();
    assertThat(
            jdbc.queryForObject(
                "select count(*) from accounts where user_id = ?", Integer.class, ana.id()))
        .isZero();
  }

  @Test
  void prazoNoPassadoERecusadoAoCriarEAoAlterar() throws Exception {
    Map<String, Object> past = new LinkedHashMap<>();
    past.put("name", "Atrasada");
    past.put("targetAmount", "100.00");
    past.put("targetDate", "2026-11-09");
    goals
        .api
        .call(ana, HttpMethod.POST, "/goals", past)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("targetDate"));

    past.put("targetDate", "2026-11-10");
    JsonNode created =
        goals.api.json(
            goals
                .api
                .call(ana, HttpMethod.POST, "/goals", past)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.targetDate").value("2026-11-10")));
    long goal = created.get("id").asLong();
    long version = created.get("version").asLong();

    goals
        .api
        .call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goal,
            Map.of("version", version, "targetDate", "2026-11-09"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("targetDate"));

    // Passou o prazo: o mesmo prazo, reenviado sem mudança, continua aceito.
    clock.set(Instant.parse("2026-11-20T15:00:00Z"));
    ana = goals.relogin(ana);
    goals
        .api
        .call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goal,
            Map.of("version", version, "targetDate", "2026-11-10", "name", "Atrasada 2"))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.name").value("Atrasada 2"))
        .andExpect(jsonPath("$.targetDate").value("2026-11-10"));
  }
}
