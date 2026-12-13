package com.jvtech.gefinc.dashboard;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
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

class CashflowIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private TestUser bia;
  private long checking;
  private long card;
  private long salary;
  private long food;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-10T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    bia = users.registerAndLogin("bia@example.com");
    checking = api.checking(ana, "Itaú");
    card = api.card(ana, "Nubank", 10, 17);
    salary = api.category(ana, "Salário");
    food = api.category(ana, "Alimentação");
  }

  private long checkingWithOpening(TestUser user, String name, String opening, boolean include)
      throws Exception {
    Map<String, Object> body = new HashMap<>();
    body.put("name", name);
    body.put("type", "CHECKING");
    body.put("holderType", "PF");
    body.put("openingBalance", opening);
    body.put("includeInBalance", include);
    return api.postAccount(user, body).get("id").asLong();
  }

  private long storeCredit(TestUser user, String name) throws Exception {
    return api.postAccount(user, Map.of("name", name, "type", "STORE_CREDIT")).get("id").asLong();
  }

  @Test
  void saldoResidualEAcumuladoMensalPartemDoSaldoRealSemDuplaContagem() throws Exception {
    long mainAccount = checkingWithOpening(ana, "Nubank Conta", "1000.00", true);
    // Conta fora do saldo geral não deve entrar na projeção.
    long ignoredAccount = checkingWithOpening(ana, "Reserva", "5000.00", false);

    // Salário em nov/05 já vencido (hoje é nov/10) -> auto-liquidado pelo BalanceService (entra no
    // saldo real atual: 1000 + 5000 = 6000; não entra de novo como pendente em nov).
    // Nos meses seguintes (dez, jan), salário está PENDING (+5000 por mês).
    api.createGroup(
        ana, api.fixedBody("Salário", "5000.00", mainAccount, salary, "2026-11-05", "2026-11-05"));
    // Despesa pendente em nov/12 (-1200).
    api.createGroup(
        ana, api.variableBody("Mercado", "1200.00", mainAccount, food, "2026-11-08", "2026-11-12"));
    // Despesa na conta ignorada não impacta projeção acumulada.
    api.createGroup(
        ana,
        api.variableBody("Aporte", "900.00", ignoredAccount, food, "2026-11-15", "2026-11-15"));
    // Parcelado no cartão: 3x 100 em dez, jan, fev.
    Map<String, Object> installments =
        api.groupBody("INSTALLMENT", "Geladeira", "300.00", card, food, "2026-11-12", null);
    installments.put("totalInstallments", 3);
    api.createGroup(ana, installments);

    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-11&months=3", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.length()").value(3))
        .andExpect(jsonPath("$[0].month").value("2026-11"))
        .andExpect(jsonPath("$[0].expectedIncome").value("5000.00"))
        .andExpect(jsonPath("$[0].expectedExpense").value("2100.00"))
        .andExpect(jsonPath("$[0].residual").value("2900.00"))
        .andExpect(jsonPath("$[0].openingBalance").value("6000.00"))
        .andExpect(jsonPath("$[0].projectedEndBalance").value("4800.00"))
        .andExpect(jsonPath("$[1].month").value("2026-12"))
        .andExpect(jsonPath("$[1].expectedExpense").value("100.00"))
        .andExpect(jsonPath("$[1].residual").value("4900.00"))
        .andExpect(jsonPath("$[1].openingBalance").value("4800.00"))
        .andExpect(jsonPath("$[1].projectedEndBalance").value("9700.00"))
        .andExpect(jsonPath("$[2].openingBalance").value("9700.00"))
        .andExpect(jsonPath("$[2].projectedEndBalance").value("14600.00"));
  }

  @Test
  void despesaMaiorQueAReceitaDaSaldoNegativo() throws Exception {
    api.createGroup(
        ana, api.variableBody("Reforma", "9000.00", checking, food, "2026-11-08", "2026-11-12"));

    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-11&months=1", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$[0].expectedIncome").value("0.00"))
        .andExpect(jsonPath("$[0].residual").value("-9000.00"))
        .andExpect(jsonPath("$[0].openingBalance").value("0.00"))
        .andExpect(jsonPath("$[0].projectedEndBalance").value("-9000.00"));
  }

  @Test
  void naoDuplicaItemJaPagoNoSaldoProjetadoEMantemNosPrevistos() throws Exception {
    long acc = checkingWithOpening(ana, "Conta Principal", "500.00", true);
    JsonNode group =
        api.createGroup(
            ana, api.variableBody("Mercado", "200.00", acc, food, "2026-11-08", "2026-11-09"));
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + group.get("transactions").get(0).get("id").asLong() + "/pay",
            Map.of("paymentDate", "2026-11-09"))
        .andExpect(status().isOk());

    // Saldo real hoje já é 500 - 200 = 300. O item pago continua em expectedExpense (FR-028),
    // mas não é descontado novamente em projectedEndBalance.
    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-11&months=2", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$[0].expectedExpense").value("200.00"))
        .andExpect(jsonPath("$[0].openingBalance").value("300.00"))
        .andExpect(jsonPath("$[0].projectedEndBalance").value("300.00"))
        .andExpect(jsonPath("$[1].expectedExpense").value("0.00"))
        .andExpect(jsonPath("$[1].residual").value("0.00"))
        .andExpect(jsonPath("$[1].openingBalance").value("300.00"))
        .andExpect(jsonPath("$[1].projectedEndBalance").value("300.00"));
  }

  @Test
  void faturaDeCartaoComPagamentoParcialECrediarioSemDuplaContagem() throws Exception {
    long acc = checkingWithOpening(ana, "Conta Principal", "1000.00", true);
    long linkedCard = api.cardOn(ana, "Visa", 10, 17, acc).get("id").asLong();
    long crediario = storeCredit(ana, "Loja X");

    // Compra no cartão em nov/02 (vence na fatura de nov/17): R$ 500.
    api.createGroup(
        ana, api.variableBody("Notebook", "500.00", linkedCard, food, "2026-11-02", null));
    // Pagamento parcial da fatura em nov/08 de R$ 200 (já saiu da conta: saldo atual = 800).
    api.call(
            ana,
            HttpMethod.POST,
            "/accounts/" + linkedCard + "/invoices/2026-11/payments",
            Map.of("amount", "200.00", "paidAt", "2026-11-08"))
        .andExpect(status().isCreated());

    // Crediário: 2x R$ 150 (nov/20 pendente e dez/20 pendente).
    Map<String, Object> crediarioGroup =
        api.groupBody("INSTALLMENT", "Sofá", "300.00", crediario, food, "2026-11-05", "2026-11-20");
    crediarioGroup.put("totalInstallments", 2);
    api.createGroup(ana, crediarioGroup);

    // Saldo atual = 800.
    // Restante da fatura em nov = 500 - 200 = 300; crediário em nov = 150 -> fim de nov = 350.
    // Crediário em dez = 150 -> fim de dez = 200.
    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-11&months=2", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$[0].openingBalance").value("800.00"))
        .andExpect(jsonPath("$[0].projectedEndBalance").value("350.00"))
        .andExpect(jsonPath("$[1].openingBalance").value("350.00"))
        .andExpect(jsonPath("$[1].projectedEndBalance").value("200.00"));
  }

  @Test
  void curvaDiariaMostraValeNegativoAntesDoSalarioEBateComSaldoFinalMensal() throws Exception {
    long acc = checkingWithOpening(ana, "Conta Principal", "1000.00", true);
    // Aluguel de R$ 1200 vence em nov/12 (saldo cai para -200).
    api.createGroup(
        ana, api.variableBody("Aluguel", "1200.00", acc, food, "2026-11-01", "2026-11-12"));
    // Salário de R$ 3000 cai em nov/15 (saldo sobe para 2800).
    api.createGroup(
        ana, api.variableBody("Salário", "3000.00", acc, salary, "2026-11-01", "2026-11-15"));

    api.call(ana, HttpMethod.GET, "/cashflow/daily?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.month").value("2026-11"))
        .andExpect(jsonPath("$.openingBalance").value("1000.00"))
        .andExpect(jsonPath("$.lowestBalance").value("-200.00"))
        .andExpect(jsonPath("$.lowestBalanceDate").value("2026-11-12"))
        // Hoje é 2026-11-10 -> 21 dias até 2026-11-30 (inclusive).
        .andExpect(jsonPath("$.days.length()").value(21))
        .andExpect(jsonPath("$.days[0].date").value("2026-11-10"))
        .andExpect(jsonPath("$.days[0].projectedBalance").value("1000.00"))
        .andExpect(jsonPath("$.days[2].date").value("2026-11-12"))
        .andExpect(jsonPath("$.days[2].expense").value("1200.00"))
        .andExpect(jsonPath("$.days[2].projectedBalance").value("-200.00"))
        .andExpect(jsonPath("$.days[5].date").value("2026-11-15"))
        .andExpect(jsonPath("$.days[5].income").value("3000.00"))
        .andExpect(jsonPath("$.days[5].projectedBalance").value("2800.00"))
        .andExpect(jsonPath("$.days[20].date").value("2026-11-30"))
        .andExpect(jsonPath("$.days[20].projectedBalance").value("2800.00"));

    // Paridade: saldo final da curva diária == projectedEndBalance do mês em /cashflow.
    JsonNode monthly = api.get(ana, "/cashflow?from=2026-11&months=1");
    assertThat(monthly.get(0).get("projectedEndBalance").asText()).isEqualTo("2800.00");
  }

  @Test
  void usuariosNaoEnxergamOFluxoDeCaixaUmDoOutro() throws Exception {
    api.createGroup(
        ana, api.fixedBody("Salário", "5000.00", checking, salary, "2026-11-05", "2026-11-05"));

    JsonNode bias = api.get(bia, "/cashflow?from=2026-11&months=2");
    assertThat(bias.get(0).get("expectedIncome").asText()).isEqualTo("0.00");
    assertThat(bias.get(0).get("residual").asText()).isEqualTo("0.00");
    assertThat(bias.get(0).get("openingBalance").asText()).isEqualTo("0.00");
    assertThat(bias.get(0).get("projectedEndBalance").asText()).isEqualTo("0.00");

    JsonNode biasDaily = api.get(bia, "/cashflow/daily?month=2026-11");
    assertThat(biasDaily.get("openingBalance").asText()).isEqualTo("0.00");
    assertThat(biasDaily.get("lowestBalance").asText()).isEqualTo("0.00");
  }

  @Test
  void parametrosInvalidosSaoRecusados() throws Exception {
    api.call(ana, HttpMethod.GET, "/cashflow?months=3", null).andExpect(status().isBadRequest());
    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-11&months=30", null)
        .andExpect(status().isBadRequest());
    api.call(ana, HttpMethod.GET, "/cashflow/daily", null).andExpect(status().isBadRequest());
  }
}
