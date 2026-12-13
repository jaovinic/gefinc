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

class HolderTypeFilterIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private long checkingPf;
  private long checkingPj;
  private long cardPf;
  private long cardPj;
  private long salary;
  private long food;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-10T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana.pj@example.com");

    checkingPf = checking(ana, "Itaú PF", "PF", "1000.00");
    checkingPj = checking(ana, "Cora PJ", "PJ", "5000.00");
    cardPf = api.cardOn(ana, "Nubank PF", 10, 17, checkingPf).get("id").asLong();
    cardPj = api.cardOn(ana, "Cora Card PJ", 10, 17, checkingPj).get("id").asLong();
    salary = api.category(ana, "Salário");
    food = api.category(ana, "Alimentação");
  }

  private long checking(TestUser user, String name, String holderType, String opening)
      throws Exception {
    Map<String, Object> body = new HashMap<>();
    body.put("name", name);
    body.put("type", "CHECKING");
    body.put("holderType", holderType);
    body.put("openingBalance", opening);
    return api.postAccount(user, body).get("id").asLong();
  }

  @Test
  void isolaSaldosPainelFluxoELancamentosEntrePfEPjEExibeTransferenciasInterTitular()
      throws Exception {
    // Receita futura PF (+2000 em nov/15) e despesa PF no cartão PF (300 na fatura nov/17).
    api.createGroup(
        ana,
        api.variableBody("Freela PF", "2000.00", checkingPf, salary, "2026-11-01", "2026-11-15"));
    api.createGroup(
        ana, api.variableBody("Mercado PF", "300.00", cardPf, food, "2026-11-02", null));

    // Receita futura PJ (+8000 em nov/14) e despesa PJ na conta PJ (1500 em nov/12) + cartão PJ
    // (400).
    api.createGroup(
        ana,
        api.variableBody(
            "Faturamento PJ", "8000.00", checkingPj, salary, "2026-11-01", "2026-11-14"));
    api.createGroup(
        ana,
        api.variableBody("Servidor PJ", "1500.00", checkingPj, food, "2026-11-01", "2026-11-12"));
    api.createGroup(ana, api.variableBody("Ads PJ", "400.00", cardPj, food, "2026-11-03", null));

    // Transferência inter-titular já realizada (nov/08): PJ -> PF R$ 2500 (pró-labore).
    api.call(
            ana,
            HttpMethod.POST,
            "/transfers",
            Map.of(
                "fromAccountId", checkingPj,
                "toAccountId", checkingPf,
                "amount", "2500.00",
                "transferDate", "2026-11-08",
                "description", "Pró-labore"))
        .andExpect(status().isCreated());
    // Aporte PF -> PJ em nov/09: R$ 500.
    api.call(
            ana,
            HttpMethod.POST,
            "/transfers",
            Map.of(
                "fromAccountId", checkingPf,
                "toAccountId", checkingPj,
                "amount", "500.00",
                "transferDate", "2026-11-09",
                "description", "Aporte"))
        .andExpect(status().isCreated());

    // Saldos reais hoje:
    // PF = 1000 + 2500 - 500 = 3000.00
    // PJ = 5000 - 2500 + 500 = 3000.00
    // Total = 6000.00
    api.call(ana, HttpMethod.GET, "/balances?holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.total").value("3000.00"))
        .andExpect(jsonPath("$.accounts.length()").value(1))
        .andExpect(jsonPath("$.accounts[0].name").value("Itaú PF"));

    api.call(ana, HttpMethod.GET, "/balances?holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.total").value("3000.00"))
        .andExpect(jsonPath("$.accounts.length()").value(1))
        .andExpect(jsonPath("$.accounts[0].name").value("Cora PJ"));

    // Dashboard Todos: sem interHolderTransfers.
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalIncome").value("10000.00"))
        .andExpect(jsonPath("$.totalMonth").value("2200.00"))
        .andExpect(jsonPath("$.byCard.length()").value(2))
        .andExpect(jsonPath("$.interHolderTransfers").doesNotExist());

    // Dashboard PF: só receitas/despesas/cartão PF + resumo inter-titular (inflow 2500, outflow
    // 500, net +2000).
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalIncome").value("2000.00"))
        .andExpect(jsonPath("$.totalMonth").value("300.00"))
        .andExpect(jsonPath("$.byCard.length()").value(1))
        .andExpect(jsonPath("$.byCard[0].name").value("Nubank PF"))
        .andExpect(jsonPath("$.interHolderTransfers.inflow").value("2500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.outflow").value("500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.net").value("2000.00"));

    // Dashboard PJ: só receitas/despesas/cartão PJ + resumo inter-titular (inflow 500, outflow
    // 2500, net -2000).
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11&holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalIncome").value("8000.00"))
        .andExpect(jsonPath("$.totalMonth").value("1900.00"))
        .andExpect(jsonPath("$.byCard.length()").value(1))
        .andExpect(jsonPath("$.byCard[0].name").value("Cora Card PJ"))
        .andExpect(jsonPath("$.interHolderTransfers.inflow").value("500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.outflow").value("2500.00"))
        .andExpect(jsonPath("$.interHolderTransfers.net").value("-2000.00"));

    // Cashflow PF: saldo inicial 3000 + 2000 - 300 = 4700.
    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-11&months=1&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$[0].expectedIncome").value("2000.00"))
        .andExpect(jsonPath("$[0].expectedExpense").value("300.00"))
        .andExpect(jsonPath("$[0].openingBalance").value("3000.00"))
        .andExpect(jsonPath("$[0].projectedEndBalance").value("4700.00"));

    // Cashflow diário PJ: saldo inicial 3000, dia 12 (-1500 -> 1500), dia 14 (+8000 -> 9500), dia
    // 17 (-400 -> 9100).
    api.call(ana, HttpMethod.GET, "/cashflow/daily?month=2026-11&holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.openingBalance").value("3000.00"))
        .andExpect(jsonPath("$.lowestBalance").value("1500.00"))
        .andExpect(jsonPath("$.lowestBalanceDate").value("2026-11-12"));

    // Lançamentos filtrados por PF trazem os 2 itens PF (conta PF + cartão PF).
    api.call(ana, HttpMethod.GET, "/transactions?month=2026-11&holderType=PF", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalElements").value(2));

    // Lançamentos filtrados por PJ trazem os 3 itens PJ (conta PJ + cartão PJ).
    api.call(ana, HttpMethod.GET, "/transactions?month=2026-11&holderType=PJ", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalElements").value(3));
  }
}
