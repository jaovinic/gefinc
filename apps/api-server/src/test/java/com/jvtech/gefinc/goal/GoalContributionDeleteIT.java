package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * Excluir aporte ou resgate: desfaz a movimentação sem deixar negativo o total da meta nem a conta
 * debitada. Cada caso confere a soma "contas mais metas".
 */
class GoalContributionDeleteIT extends IntegrationTestBase {

  private GoalSupport goals;
  private TestUser ana;
  private long a;
  private long b;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    a = goals.checking(ana, "Conta A", "1000.00");
    b = goals.cash(ana, "Conta B", "0.00");
  }

  /** Saldo geral mais o total de todas as metas (qualquer status). */
  private BigDecimal wealth() throws Exception {
    BigDecimal sum = new BigDecimal(goals.total(ana));
    for (JsonNode goal : goals.api.get(ana, "/goals").get("items")) {
      sum = sum.add(new BigDecimal(goal.get("currentAmount").asText()));
    }
    return sum;
  }

  private long payExpense(long account, String amount) throws Exception {
    long food = goals.api.category(ana, "Alimentação");
    JsonNode group =
        goals.api.createGroup(
            ana,
            goals.api.variableBody("Despesa", amount, account, food, "2026-11-01", "2026-11-10"));
    long id = group.get("transactions").get(0).get("id").asLong();
    goals
        .api
        .call(
            ana,
            HttpMethod.POST,
            "/transactions/" + id + "/pay",
            Map.of("paymentDate", "2026-11-10"))
        .andExpect(status().isOk());
    return id;
  }

  @Test
  void aporteMaiorQueOTotalAposResgateERecusadoEOMenorEPermitido() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long deposit = goals.contributeOk(ana, goal, a, "500.00").get("id").asLong();
    goals.contributeOk(ana, goal, a, "-400.00");
    BigDecimal before = wealth();

    goals
        .removeContribution(ana, goal, deposit)
        .andExpect(status().isConflict())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("INSUFFICIENT_BALANCE"))
        .andExpect(jsonPath("$.subject").value("GOAL"))
        .andExpect(jsonPath("$.accountId").doesNotExist())
        .andExpect(jsonPath("$.available").value("100.00"))
        .andExpect(jsonPath("$.required").value("500.00"))
        .andExpect(
            jsonPath("$.detail")
                .value("Saldo insuficiente na meta: há R$ 100,00 e são necessários R$ 500,00."));
    assertThat(wealth()).isEqualByComparingTo(before);
    assertThat(goals.current(ana, goal)).isEqualTo("100.00");
  }

  @Test
  void aporteDe100ComAportesQueSomam500EResgateDe400PodeSerExcluido() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    goals.contributeOk(ana, goal, a, "400.00");
    long small = goals.contributeOk(ana, goal, a, "100.00").get("id").asLong();
    goals.contributeOk(ana, goal, b, "-400.00");
    BigDecimal before = wealth();
    assertThat(goals.balance(ana, a)).isEqualTo("500.00");

    goals.removeContribution(ana, goal, small).andExpect(status().isNoContent());

    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
    assertThat(goals.balance(ana, a)).isEqualTo("600.00");
    assertThat(goals.contributions(ana, goal)).hasSize(2);
    assertThat(wealth()).isEqualByComparingTo(before);
  }

  @Test
  void excluirResgateDebitaODestinoERecusaSemSaldoNoDestino() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long other = goals.goalId(ana, "Outra", "5000.00", null);
    goals.contributeOk(ana, goal, a, "100.00");
    long withdraw = goals.contributeOk(ana, goal, b, "-100.00").get("id").asLong();
    // A carteira B fica sem o dinheiro: foi aportada em outra meta.
    goals.contributeOk(ana, other, b, "100.00");
    BigDecimal before = wealth();

    goals
        .removeContribution(ana, goal, withdraw)
        .andExpect(status().isConflict())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("INSUFFICIENT_BALANCE"))
        .andExpect(jsonPath("$.subject").value("ACCOUNT"))
        .andExpect(jsonPath("$.accountId").value(b))
        .andExpect(jsonPath("$.available").value("0.00"))
        .andExpect(jsonPath("$.required").value("100.00"))
        .andExpect(
            jsonPath("$.detail")
                .value(
                    "Saldo insuficiente na conta Conta B: há R$ 0,00 e são necessários R$ 100,00."));
    assertThat(wealth()).isEqualByComparingTo(before);

    // Com saldo no destino a exclusão passa e devolve o valor à meta.
    long later = goals.contributeOk(ana, other, b, "-100.00").get("id").asLong();
    assertThat(later).isPositive();
    goals.removeContribution(ana, goal, withdraw).andExpect(status().isNoContent());
    assertThat(goals.balance(ana, b)).isEqualTo("0.00");
    assertThat(goals.current(ana, goal)).isEqualTo("100.00");
  }

  @Test
  void contaJaNegativaAindaRecebeCreditoDaExclusaoDeAporte() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long deposit = goals.contributeOk(ana, goal, a, "800.00").get("id").asLong();
    payExpense(a, "400.00"); // 1000 - 800 - 400 = -200
    assertThat(goals.balance(ana, a)).isEqualTo("-200.00");
    BigDecimal before = wealth();

    goals.removeContribution(ana, goal, deposit).andExpect(status().isNoContent());

    assertThat(goals.balance(ana, a)).isEqualTo("600.00");
    assertThat(wealth().subtract(before)).isEqualByComparingTo("0.00");
  }

  @Test
  void contaInativaPodeReceberAExclusaoDeAporteEDeResgate() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "300.00");
    long deposit = goals.contributeOk(ana, goal, a, "200.00").get("id").asLong();
    long withdraw = goals.contributeOk(ana, goal, b, "-100.00").get("id").asLong();
    goals.api.updateAccount(ana, a, Map.of("active", false)).andExpect(status().isOk());
    goals.api.updateAccount(ana, b, Map.of("active", false)).andExpect(status().isOk());

    // O resgate volta primeiro: o destino inativo tem saldo (100) para devolver.
    goals.removeContribution(ana, goal, withdraw).andExpect(status().isNoContent());
    goals.removeContribution(ana, goal, deposit).andExpect(status().isNoContent());

    assertThat(goals.balance(ana, a)).isEqualTo("1000.00");
    assertThat(goals.balance(ana, b)).isEqualTo("0.00");
    assertThat(goals.current(ana, goal)).isEqualTo("300.00");
  }

  @Test
  void linhasExternasVerificamSoOTotalENaoMexemEmContaNemTransferencia() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "500.00");
    long initial = goals.contributions(ana, goal).get(0).get("id").asLong();
    jdbc.update(
        "insert into goal_contributions (goal_id, user_id, amount, contribution_date, funding,"
            + " origin) values (?, ?, 40.00, '2026-11-01', 'EXTERNAL', 'LEGACY')",
        goal,
        ana.id());
    long legacy =
        jdbc.queryForObject(
            "select id from goal_contributions where origin = 'LEGACY'", Long.class);
    String balanceA = goals.balance(ana, a);

    goals.removeContribution(ana, goal, legacy).andExpect(status().isNoContent());
    assertThat(goals.current(ana, goal)).isEqualTo("500.00");
    goals.removeContribution(ana, goal, initial).andExpect(status().isNoContent());

    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
    assertThat(goals.balance(ana, a)).isEqualTo(balanceA);
    assertThat(jdbc.queryForObject("select count(*) from account_transfers", Integer.class))
        .isZero();
    assertThat(jdbc.queryForObject("select count(*) from goal_contributions", Integer.class))
        .isZero();
  }

  @Test
  void anotacaoAnteriorSoPodeSerExcluidaSeOTotalDaMetaPermitir() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "100.00");
    jdbc.update(
        "insert into goal_contributions (goal_id, user_id, amount, contribution_date, funding,"
            + " origin) values (?, ?, 40.00, '2026-11-01', 'EXTERNAL', 'LEGACY')",
        goal,
        ana.id());
    long legacy =
        jdbc.queryForObject(
            "select id from goal_contributions where origin = 'LEGACY'", Long.class);
    goals.contributeOk(ana, goal, a, "-130.00");

    goals
        .removeContribution(ana, goal, legacy)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.subject").value("GOAL"))
        .andExpect(jsonPath("$.available").value("10.00"))
        .andExpect(jsonPath("$.required").value("40.00"));
  }

  @Test
  void metaConcluidaOuArquivadaPermiteExcluirEODinheiroVoltaParaAConta() throws Exception {
    JsonNode created = goals.goal(ana, "Viagem", "5000.00", null);
    long goal = created.get("id").asLong();
    long first = goals.contributeOk(ana, goal, a, "100.00").get("id").asLong();
    long second = goals.contributeOk(ana, goal, a, "50.00").get("id").asLong();
    long third = goals.contributeOk(ana, goal, a, "25.00").get("id").asLong();
    JsonNode afterContrib = goals.goalOf(ana, goal);
    goals
        .api
        .call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goal,
            Map.of("version", afterContrib.get("version").asLong(), "status", "COMPLETED"))
        .andExpect(status().isOk());

    goals.removeContribution(ana, goal, first).andExpect(status().isNoContent());
    assertThat(goals.goalOf(ana, goal).get("status").asText()).isEqualTo("COMPLETED");
    assertThat(goals.balance(ana, a)).isEqualTo("925.00");

    JsonNode completed = goals.goalOf(ana, goal);
    goals
        .api
        .call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goal,
            Map.of("version", completed.get("version").asLong(), "status", "ARCHIVED"))
        .andExpect(status().isOk());
    goals.removeContribution(ana, goal, second).andExpect(status().isNoContent());
    assertThat(goals.goalOf(ana, goal).get("status").asText()).isEqualTo("ARCHIVED");
    assertThat(goals.balance(ana, a)).isEqualTo("975.00");
    assertThat(third).isPositive();
    assertThat(goals.current(ana, goal)).isEqualTo("25.00");
  }

  @Test
  void aporteExcluidoVoltaParaAContaDeOrigemEnaoParaAOutra() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long cash = goals.cash(ana, "Caixa", "200.00");
    goals.contributeOk(ana, goal, a, "100.00");
    long fromCash = goals.contributeOk(ana, goal, cash, "100.00").get("id").asLong();

    goals.removeContribution(ana, goal, fromCash).andExpect(status().isNoContent());

    assertThat(goals.balance(ana, cash)).isEqualTo("200.00");
    assertThat(goals.balance(ana, a)).isEqualTo("900.00");
  }

  @Test
  void metaExcluidaRespondeNaoEncontrado() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long deposit = goals.contributeOk(ana, goal, a, "100.00").get("id").asLong();
    goals.removeContribution(ana, goal, deposit).andExpect(status().isNoContent());
    long again = goals.contributeOk(ana, goal, a, "100.00").get("id").asLong();
    goals.contributeOk(ana, goal, a, "-100.00");
    goals
        .api
        .call(ana, HttpMethod.DELETE, "/goals/" + goal, null)
        .andExpect(status().isNoContent());

    goals.removeContribution(ana, goal, again).andExpect(status().isNotFound());
    goals.removeContribution(ana, goal, deposit).andExpect(status().isNotFound());
  }

  @Test
  void reenvioDaExclusaoComAMesmaChaveNaoDevolveDuasVezes() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long deposit = goals.contributeOk(ana, goal, a, "100.00").get("id").asLong();
    String key = UUID.randomUUID().toString();

    goals.removeContributionWithKey(ana, goal, deposit, key).andExpect(status().isNoContent());
    goals
        .removeContributionWithKey(ana, goal, deposit, key)
        .andExpect(status().isNoContent())
        .andExpect(header().string("Idempotent-Replayed", "true"));

    assertThat(goals.balance(ana, a)).isEqualTo("1000.00");
    // Sem a chave, a repetição responde como a movimentação já inexistente.
    goals.removeContribution(ana, goal, deposit).andExpect(status().isNotFound());
  }

  @Test
  void liquidaReceitaVencidaHojeAntesDeVerificarOSaldoDoDestino() throws Exception {
    long dest = goals.checking(ana, "Destino", "0.00");
    long salary = goals.api.category(ana, "Salário");
    long goal = goals.goalId(ana, "Viagem", "5000.00", "100.00");
    long withdraw = goals.contributeOk(ana, goal, dest, "-100.00").get("id").asLong();
    payExpense(dest, "100.00");
    assertThat(goals.balance(ana, dest)).isEqualTo("0.00");
    // Receita que só vence amanhã: depois de avançar o dia, está pendente e vencida.
    goals.api.createGroup(
        ana, goals.api.variableBody("Salário", "100.00", dest, salary, "2026-11-01", "2026-11-11"));
    clock.set(Instant.parse("2026-11-11T15:00:00Z"));
    ana = goals.relogin(ana);

    goals.removeContribution(ana, goal, withdraw).andExpect(status().isNoContent());

    assertThat(goals.balance(ana, dest)).isEqualTo("0.00");
    assertThat(goals.current(ana, goal)).isEqualTo("100.00");
  }

  @Test
  void diaPassadoPodeFicarNegativoRetroativamenteMasHojeNao() throws Exception {
    long pj = goals.checking(ana, "Conta PJ", "PJ", "0.00", true);
    long salary = goals.api.category(ana, "Salário");
    long goal = goals.goalId(ana, "Viagem", "5000.00", "100.00");
    long other = goals.goalId(ana, "Outra", "5000.00", null);
    clock.set(Instant.parse("2026-10-05T15:00:00Z"));
    ana = goals.relogin(ana);
    long withdraw = goals.contributeOk(ana, goal, pj, "-100.00").get("id").asLong();
    clock.set(Instant.parse("2026-10-20T15:00:00Z"));
    ana = goals.relogin(ana);
    goals.contributeOk(ana, other, pj, "100.00");
    clock.set(Instant.parse("2026-11-10T15:00:00Z"));
    ana = goals.relogin(ana);
    goals.api.createGroup(
        ana, goals.api.variableBody("Receita", "100.00", pj, salary, "2026-11-01", "2026-11-05"));
    assertThat(goals.balance(ana, pj)).isEqualTo("100.00");
    assertThat(
            goals
                .api
                .get(ana, "/cashflow/daily?month=2026-10&holderType=PJ")
                .get("days")
                .get(19)
                .get("projectedBalance")
                .asText())
        .isEqualTo("0.00");

    goals.removeContribution(ana, goal, withdraw).andExpect(status().isNoContent());

    assertThat(goals.balance(ana, pj)).isEqualTo("0.00");
    assertThat(
            goals
                .api
                .get(ana, "/cashflow/daily?month=2026-10&holderType=PJ")
                .get("days")
                .get(19)
                .get("projectedBalance")
                .asText())
        .isEqualTo("-100.00");
  }

  @Test
  void saldoInicialResgatadoEAporteNovoSequenciaA() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "500.00");
    long initial = goals.contributions(ana, goal).get(0).get("id").asLong();
    long withdraw = goals.contributeOk(ana, goal, b, "-500.00").get("id").asLong();
    goals.contributeOk(ana, goal, a, "300.00");
    assertThat(goals.external(ana, goal)).isEqualTo("0.00");
    BigDecimal before = wealth();

    goals
        .removeContribution(ana, goal, initial)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.subject").value("GOAL"))
        .andExpect(jsonPath("$.available").value("300.00"))
        .andExpect(jsonPath("$.required").value("500.00"));
    assertThat(wealth()).isEqualByComparingTo(before);

    // Excluir antes o resgate (B tem saldo para devolvê-lo) libera o saldo inicial.
    goals.removeContribution(ana, goal, withdraw).andExpect(status().isNoContent());
    assertThat(goals.external(ana, goal)).isEqualTo("500.00");
    assertThat(wealth()).isEqualByComparingTo(before);
    goals.removeContribution(ana, goal, initial).andExpect(status().isNoContent());
    assertThat(goals.current(ana, goal)).isEqualTo("300.00");
    assertThat(wealth()).isEqualByComparingTo(before.subtract(new BigDecimal("500.00")));
  }

  @Test
  void aporteEResgateDeMesmoValorSequenciaB() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long other = goals.goalId(ana, "Outra", "5000.00", null);
    long deposit = goals.contributeOk(ana, goal, a, "100.00").get("id").asLong();
    long withdraw = goals.contributeOk(ana, goal, b, "-100.00").get("id").asLong();
    goals.contributeOk(ana, other, b, "100.00");

    goals
        .removeContribution(ana, goal, deposit)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.subject").value("GOAL"))
        .andExpect(jsonPath("$.available").value("0.00"))
        .andExpect(jsonPath("$.required").value("100.00"));
    goals
        .removeContribution(ana, goal, withdraw)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.subject").value("ACCOUNT"))
        .andExpect(jsonPath("$.accountId").value(b))
        .andExpect(jsonPath("$.available").value("0.00"))
        .andExpect(jsonPath("$.required").value("100.00"));
  }
}
