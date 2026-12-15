package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * Fluxo de caixa mensal: "Guardado em metas" e "Resgatado de metas" em campos próprios, sem alterar
 * receitas, despesas previstas nem o resíduo; os saldos já refletem a razão.
 */
class GoalCashflowIT extends IntegrationTestBase {

  private GoalSupport goals;
  private TestUser ana;
  private long itau;
  private long pj;
  private long reserve;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    clock.set(Instant.parse("2026-10-15T15:00:00Z"));
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    itau = goals.checking(ana, "Itaú", "PF", "1000.00", true);
    pj = goals.checking(ana, "Conta PJ", "PJ", "500.00", true);
    reserve = goals.checking(ana, "Reserva", "PF", "200.00", false);

    long goal = goals.goalId(ana, "Viagem", "9000.00", null);
    goals.contributeOk(ana, goal, itau, "100.00");
    goals.contributeOk(ana, goal, pj, "60.00");
    goals.contributeOk(ana, goal, reserve, "10.00");
    goals.contributeOk(ana, goal, itau, "-30.00");

    clock.set(Instant.parse("2026-11-10T15:00:00Z"));
    ana = goals.relogin(ana);
    goals.contributeOk(ana, goal, itau, "200.00");
    long food = goals.api.category(ana, "Alimentação");
    goals.api.createGroup(
        ana, goals.api.variableBody("Mercado", "80.00", itau, food, "2026-11-01", "2026-11-20"));
  }

  private JsonNode months(String holder) throws Exception {
    return goals.api.json(
        goals
            .api
            .call(
                ana,
                HttpMethod.GET,
                "/cashflow?from=2026-10&months=3" + (holder == null ? "" : "&holderType=" + holder),
                null)
            .andExpect(status().isOk())
            .andExpect(matchesContract()));
  }

  @Test
  void mesPassadoEAtualTrazemMetasEmCamposProprios() throws Exception {
    JsonNode result = months(null);

    JsonNode oct = result.get(0);
    assertThat(oct.get("month").asText()).isEqualTo("2026-10");
    assertThat(oct.get("goalDeposits").asText()).isEqualTo("170.00");
    assertThat(oct.get("goalWithdrawals").asText()).isEqualTo("30.00");
    assertThat(oct.get("expectedIncome").asText()).isEqualTo("0.00");
    assertThat(oct.get("expectedExpense").asText()).isEqualTo("0.00");
    assertThat(oct.get("residual").asText()).isEqualTo("0.00");
    assertThat(oct.get("openingBalance").asText()).isEqualTo("1500.00");
    assertThat(oct.get("projectedEndBalance").asText()).isEqualTo("1370.00");

    JsonNode nov = result.get(1);
    assertThat(nov.get("goalDeposits").asText()).isEqualTo("200.00");
    assertThat(nov.get("goalWithdrawals").asText()).isEqualTo("0.00");
    assertThat(nov.get("expectedExpense").asText()).isEqualTo("80.00");
    assertThat(nov.get("residual").asText()).isEqualTo("-80.00");
    assertThat(nov.get("openingBalance").asText()).isEqualTo("1170.00");
    assertThat(nov.get("projectedEndBalance").asText()).isEqualTo("1090.00");

    JsonNode dec = result.get(2);
    assertThat(dec.get("goalDeposits").asText()).isEqualTo("0.00");
    assertThat(dec.get("goalWithdrawals").asText()).isEqualTo("0.00");
  }

  @Test
  void filtroPfPjRecortaAsContasDoTitularESaldosSeguemAContasDoSaldoGeral() throws Exception {
    JsonNode pf = months("PF");
    assertThat(pf.get(0).get("goalDeposits").asText()).isEqualTo("110.00");
    assertThat(pf.get(0).get("goalWithdrawals").asText()).isEqualTo("30.00");
    assertThat(pf.get(0).get("openingBalance").asText()).isEqualTo("1000.00");
    assertThat(pf.get(0).get("projectedEndBalance").asText()).isEqualTo("930.00");
    assertThat(pf.get(1).get("goalDeposits").asText()).isEqualTo("200.00");

    JsonNode pjOnly = months("PJ");
    assertThat(pjOnly.get(0).get("goalDeposits").asText()).isEqualTo("60.00");
    assertThat(pjOnly.get(0).get("goalWithdrawals").asText()).isEqualTo("0.00");
    assertThat(pjOnly.get(0).get("openingBalance").asText()).isEqualTo("500.00");
    assertThat(pjOnly.get(0).get("projectedEndBalance").asText()).isEqualTo("440.00");
    assertThat(pjOnly.get(1).get("goalDeposits").asText()).isEqualTo("0.00");
    assertThat(pjOnly.get(1).get("expectedExpense").asText()).isEqualTo("0.00");
  }

  @Test
  void diarioDoMesCorrenteComecaHojeESoListaPendencias() throws Exception {
    JsonNode daily =
        goals.api.json(
            goals
                .api
                .call(ana, HttpMethod.GET, "/cashflow/daily?month=2026-11", null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(daily.get("days").get(0).get("date").asText()).isEqualTo("2026-11-10");
    // O aporte de hoje já está no saldo de abertura: não vira saída no dia.
    assertThat(daily.get("openingBalance").asText()).isEqualTo("1170.00");
    assertThat(daily.get("days").get(0).get("expense").asText()).isEqualTo("0.00");
    assertThat(daily.get("days").get(0).get("income").asText()).isEqualTo("0.00");
  }
}
