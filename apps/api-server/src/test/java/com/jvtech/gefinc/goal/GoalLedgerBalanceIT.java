package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import jakarta.persistence.EntityManagerFactory;
import java.time.Instant;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

/**
 * A razão das metas no saldo: o aporte debita e o resgate credita a conta, no Saldo Geral, no
 * filtro PF/PJ, no diário de mês passado e sem criar receita ou despesa.
 */
class GoalLedgerBalanceIT extends IntegrationTestBase {

  @Autowired private EntityManagerFactory entityManagerFactory;

  private GoalSupport goals;
  private TestUser ana;
  private long itau;
  private long pj;
  private long reserve;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    itau = goals.checking(ana, "Itaú", "PF", "1000.00", true);
    pj = goals.checking(ana, "Conta PJ", "PJ", "500.00", true);
    reserve = goals.checking(ana, "Reserva", "PF", "200.00", false);
  }

  private String balances(String query) throws Exception {
    return goals
        .api
        .json(
            goals
                .api
                .call(ana, HttpMethod.GET, "/balances" + query, null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()))
        .get("total")
        .asText();
  }

  @Test
  void aporteDebitaEResgateCreditaContaSaldoGeralEFiltroPfPj() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    assertThat(balances("")).isEqualTo("1500.00");

    goals.contributeOk(ana, goal, itau, "300.00");
    assertThat(goals.balance(ana, itau)).isEqualTo("700.00");
    assertThat(balances("")).isEqualTo("1200.00");
    assertThat(balances("?holderType=PF")).isEqualTo("700.00");
    assertThat(balances("?holderType=PJ")).isEqualTo("500.00");

    goals.contributeOk(ana, goal, pj, "100.00");
    assertThat(goals.balance(ana, pj)).isEqualTo("400.00");
    assertThat(balances("")).isEqualTo("1100.00");
    assertThat(balances("?holderType=PJ")).isEqualTo("400.00");

    goals.contributeOk(ana, goal, itau, "-100.00");
    assertThat(goals.balance(ana, itau)).isEqualTo("800.00");
    assertThat(balances("?holderType=PF")).isEqualTo("800.00");
    assertThat(goals.current(ana, goal)).isEqualTo("300.00");
  }

  @Test
  void contaForaDoSaldoGeralPerdeSaldoMasNaoMexeNoTotal() throws Exception {
    long goal = goals.goalId(ana, "Reserva", "1000.00", null);

    goals.contributeOk(ana, goal, reserve, "50.00");

    assertThat(goals.balance(ana, reserve)).isEqualTo("150.00");
    assertThat(balances("")).isEqualTo("1500.00");
  }

  @Test
  void aporteEResgateNaoCriamLancamentoReceitaDespesaNemTransferencia() throws Exception {
    long goal = goals.goalId(ana, "Carro", "9000.00", null);
    goals.contributeOk(ana, goal, itau, "250.00");
    goals.contributeOk(ana, goal, pj, "10.00");
    goals.contributeOk(ana, goal, itau, "-50.00");

    assertThat(jdbc.queryForObject("select count(*) from transactions", Integer.class)).isZero();
    assertThat(jdbc.queryForObject("select count(*) from transaction_groups", Integer.class))
        .isZero();
    assertThat(jdbc.queryForObject("select count(*) from account_transfers", Integer.class))
        .isZero();
    goals
        .api
        .call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalMonth").value("0.00"))
        .andExpect(jsonPath("$.totalIncome").value("0.00"));
  }

  @Test
  void diarioDeMesPassadoMostraAporteComoSaidaEResgateComoEntradaNoMesmoDia() throws Exception {
    clock.set(Instant.parse("2026-10-15T15:00:00Z"));
    ana = goals.relogin(ana);
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    goals.contributeOk(ana, goal, itau, "100.00");
    goals.contributeOk(ana, goal, itau, "-40.00");

    clock.set(Instant.parse("2026-11-10T15:00:00Z"));
    ana = goals.relogin(ana);

    JsonNode daily =
        goals.api.json(
            goals
                .api
                .call(ana, HttpMethod.GET, "/cashflow/daily?month=2026-10", null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    JsonNode day = daily.get("days").get(14);
    assertThat(day.get("date").asText()).isEqualTo("2026-10-15");
    assertThat(day.get("income").asText()).isEqualTo("40.00");
    assertThat(day.get("expense").asText()).isEqualTo("100.00");
    assertThat(day.get("projectedBalance").asText()).isEqualTo("1440.00");
    assertThat(daily.get("openingBalance").asText()).isEqualTo("1500.00");

    JsonNode pjDaily =
        goals.api.get(ana, "/cashflow/daily?month=2026-10&holderType=PJ").get("days").get(14);
    assertThat(pjDaily.get("income").asText()).isEqualTo("0.00");
    assertThat(pjDaily.get("expense").asText()).isEqualTo("0.00");
    JsonNode pfDaily =
        goals.api.get(ana, "/cashflow/daily?month=2026-10&holderType=PF").get("days").get(14);
    assertThat(pfDaily.get("expense").asText()).isEqualTo("100.00");
  }

  @Test
  void movimentoDeContaForaDoSaldoGeralNaoApareceNoDiario() throws Exception {
    clock.set(Instant.parse("2026-10-15T15:00:00Z"));
    ana = goals.relogin(ana);
    long goal = goals.goalId(ana, "Reserva", "1000.00", null);
    goals.contributeOk(ana, goal, reserve, "50.00");

    clock.set(Instant.parse("2026-11-10T15:00:00Z"));
    ana = goals.relogin(ana);

    JsonNode day = goals.api.get(ana, "/cashflow/daily?month=2026-10").get("days").get(14);
    assertThat(day.get("expense").asText()).isEqualTo("0.00");
    assertThat(day.get("income").asText()).isEqualTo("0.00");
  }

  private long statementsOfBalances() throws Exception {
    Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
    statistics.setStatisticsEnabled(true);
    try {
      statistics.clear();
      goals.api.get(ana, "/balances");
      return statistics.getPrepareStatementCount();
    } finally {
      statistics.setStatisticsEnabled(false);
    }
  }

  @Test
  void saldoComAZaoUsaOMesmoNumeroDeConsultasQualquerQueSejaOTamanhoDaRazao() throws Exception {
    long goal = goals.goalId(ana, "Grande", "50000.00", null);
    for (int i = 0; i < 3; i++) {
      goals.contributeOk(ana, goal, i % 2 == 0 ? itau : pj, "1.00");
    }
    long few = statementsOfBalances();

    for (int i = 0; i < 27; i++) {
      goals.contributeOk(ana, goal, i % 2 == 0 ? itau : pj, i % 5 == 0 ? "-1.00" : "1.00");
    }
    long many = statementsOfBalances();

    assertThat(many).isEqualTo(few);
    assertThat(jdbc.queryForObject("select count(*) from goal_contributions", Integer.class))
        .isEqualTo(30);
  }
}
