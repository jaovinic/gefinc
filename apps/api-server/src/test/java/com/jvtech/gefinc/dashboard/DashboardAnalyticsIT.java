package com.jvtech.gefinc.dashboard;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

class DashboardAnalyticsIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private long checkingPf;
  private long checkingPj;
  private long cardPf;
  private long salary;
  private long food;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-15T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("analytics@example.com");
    checkingPf = checking(ana, "Itaú PF", "PF");
    checkingPj = checking(ana, "Cora PJ", "PJ");
    cardPf = api.cardOn(ana, "Nubank PF", 10, 17, checkingPf).get("id").asLong();
    salary = api.category(ana, "Salário");
    food = api.category(ana, "Alimentação");
  }

  private long checking(TestUser user, String name, String holderType) throws Exception {
    Map<String, Object> body = new HashMap<>();
    body.put("name", name);
    body.put("type", "CHECKING");
    body.put("holderType", holderType);
    return api.postAccount(user, body).get("id").asLong();
  }

  @Test
  void calculaComparativoMensalComprometimentoDeRendaESerieHistorica() throws Exception {
    // Mês anterior (2026-10): receita 4000, despesa 2000 (variável).
    api.createGroup(
        ana,
        api.variableBody("Salário Out", "4000.00", checkingPf, salary, "2026-10-05", "2026-10-05"));
    api.createGroup(
        ana,
        api.variableBody("Gastos Out", "2000.00", checkingPf, food, "2026-10-10", "2026-10-10"));

    // Mês atual (2026-11): receita 5000 (+25%), despesa fixa 1500, parcelada 500 (cartão), variável
    // 500 = 2500 (+25%).
    api.createGroup(
        ana,
        api.variableBody("Salário Nov", "5000.00", checkingPf, salary, "2026-11-05", "2026-11-05"));
    api.createGroup(
        ana, api.fixedBody("Aluguel", "1500.00", checkingPf, food, "2026-11-10", "2026-11-10"));
    Map<String, Object> inst =
        api.groupBody("INSTALLMENT", "Notebook", "1500.00", cardPf, food, "2026-11-02", null);
    inst.put("totalInstallments", 3); // 500 em nov, dez, jan
    api.createGroup(ana, inst);
    api.createGroup(
        ana, api.variableBody("Lazer", "500.00", checkingPf, food, "2026-11-12", "2026-11-12"));

    // Conta PJ separada em 2026-11: receita 10000, despesa 1000.
    api.createGroup(
        ana, api.variableBody("NF PJ", "10000.00", checkingPj, salary, "2026-11-05", "2026-11-05"));
    api.createGroup(
        ana,
        api.variableBody("Imposto PJ", "1000.00", checkingPj, food, "2026-11-10", "2026-11-10"));

    // Dashboard PF em 2026-11:
    // comparison: prevIncome 4000 -> +25.0%, prevExpense 2000 -> +25.0%
    // incomeCommitment: fixed 1500, installment 500, variable 500, committed 2000, freeMargin 3000,
    // commitmentRatio 40.0%, savingsRate (5000-2500)/5000 = 50.0%
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.comparison.previousMonthIncome").value("4000.00"))
        .andExpect(jsonPath("$.comparison.previousMonthExpense").value("2000.00"))
        .andExpect(jsonPath("$.comparison.incomeDeltaPercent").value(25.0))
        .andExpect(jsonPath("$.comparison.expenseDeltaPercent").value(25.0))
        .andExpect(jsonPath("$.incomeCommitment.fixedAmount").value("1500.00"))
        .andExpect(jsonPath("$.incomeCommitment.installmentAmount").value("500.00"))
        .andExpect(jsonPath("$.incomeCommitment.variableAmount").value("500.00"))
        .andExpect(jsonPath("$.incomeCommitment.committedAmount").value("2000.00"))
        .andExpect(jsonPath("$.incomeCommitment.freeMargin").value("3000.00"))
        .andExpect(jsonPath("$.incomeCommitment.commitmentRatio").value(40.0))
        .andExpect(jsonPath("$.incomeCommitment.savingsRate").value(50.0));

    // Histórico de 6 meses filtrado por PF (terminando em 2026-11):
    api.call(ana, HttpMethod.GET, "/dashboard/history?months=6&until=2026-11&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.length()").value(6))
        .andExpect(jsonPath("$[0].month").value("2026-06"))
        .andExpect(jsonPath("$[4].month").value("2026-10"))
        .andExpect(jsonPath("$[4].income").value("4000.00"))
        .andExpect(jsonPath("$[4].expense").value("2000.00"))
        .andExpect(jsonPath("$[4].net").value("2000.00"))
        .andExpect(jsonPath("$[4].savingsRate").value(50.0))
        .andExpect(jsonPath("$[5].month").value("2026-11"))
        .andExpect(jsonPath("$[5].income").value("5000.00"))
        .andExpect(jsonPath("$[5].expense").value("2500.00"))
        .andExpect(jsonPath("$[5].net").value("2500.00"))
        .andExpect(jsonPath("$[5].savingsRate").value(50.0));
  }

  @Test
  void primeiroMesSemReceitaOuHistoricoTrataDivisaoPorZeroGraciosamente() throws Exception {
    api.createGroup(
        ana, api.variableBody("Mercado", "300.00", checkingPf, food, "2026-11-10", "2026-11-10"));

    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.comparison.previousMonthIncome").value("0.00"))
        .andExpect(jsonPath("$.comparison.incomeDeltaPercent").doesNotExist())
        .andExpect(jsonPath("$.comparison.expenseDeltaPercent").doesNotExist())
        .andExpect(jsonPath("$.incomeCommitment.commitmentRatio").doesNotExist())
        .andExpect(jsonPath("$.incomeCommitment.savingsRate").doesNotExist());

    api.call(ana, HttpMethod.GET, "/dashboard/history?months=30", null)
        .andExpect(status().isBadRequest());
  }
}
