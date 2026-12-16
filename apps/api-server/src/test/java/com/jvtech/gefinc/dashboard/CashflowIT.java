package com.jvtech.gefinc.dashboard;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

class CashflowIT extends IntegrationTestBase {

  @Autowired private BalanceService balanceService;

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
  void despesasPeriodicasCaemNosMesesCertosDaProjecao() throws Exception {
    Map<String, Object> ipva =
        api.fixedBody("IPVA", "1200.00", checking, food, "2026-01-20", "2026-01-20");
    ipva.put("recurrenceFrequency", "ANNUAL");
    api.createGroup(ana, ipva);
    Map<String, Object> seguro =
        api.fixedBody("Seguro", "300.00", checking, food, "2026-12-15", "2026-12-15");
    seguro.put("recurrenceFrequency", "QUARTERLY");
    api.createGroup(ana, seguro);

    api.call(ana, HttpMethod.GET, "/cashflow?from=2026-12&months=4", null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].expectedExpense").value("300.00"))
        .andExpect(jsonPath("$[1].expectedExpense").value("1200.00"))
        .andExpect(jsonPath("$[2].expectedExpense").value("0.00"))
        .andExpect(jsonPath("$[3].expectedExpense").value("300.00"));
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

  private long checkingPj(String name, String opening) throws Exception {
    Map<String, Object> body = new HashMap<>();
    body.put("name", name);
    body.put("type", "CHECKING");
    body.put("holderType", "PJ");
    body.put("openingBalance", opening);
    return api.postAccount(ana, body).get("id").asLong();
  }

  private void pay(Map<String, Object> group, String paymentDate, Long paidFromAccountId)
      throws Exception {
    long id = api.createGroup(ana, group).get("transactions").get(0).get("id").asLong();
    Map<String, Object> body = new HashMap<>();
    body.put("paymentDate", paymentDate);
    body.put("paidFromAccountId", paidFromAccountId);
    api.call(ana, HttpMethod.POST, "/transactions/" + id + "/pay", body).andExpect(status().isOk());
  }

  /** Meses por "AAAA-MM", cada um como "abertura -> fechamento". */
  private Map<String, String> balancesByMonth(String from, int months, String filter)
      throws Exception {
    Map<String, String> result = new LinkedHashMap<>();
    for (JsonNode m : api.get(ana, "/cashflow?from=" + from + "&months=" + months + filter)) {
      result.put(
          m.get("month").asText(),
          m.get("openingBalance").asText() + " -> " + m.get("projectedEndBalance").asText());
    }
    return result;
  }

  @Test
  void atrasadosDeMesesAnterioresNaoDependemDoMesInicialDaConsulta() throws Exception {
    long pf = checkingWithOpening(ana, "Conta PF", "1000.00", true);
    long pj = checkingPj("Conta PJ", "500.00");
    api.createGroup(
        ana, api.variableBody("Atraso set", "100.00", pf, food, "2026-09-01", "2026-09-10"));
    api.createGroup(
        ana, api.variableBody("Atraso out", "200.00", pj, food, "2026-10-01", "2026-10-10"));
    pay(
        api.variableBody("Pago out", "30.00", pf, food, "2026-10-01", "2026-10-15"),
        "2026-10-15",
        null);
    api.createGroup(
        ana, api.variableBody("Recebido out", "400.00", pf, salary, "2026-10-01", "2026-10-05"));
    api.createGroup(ana, api.variableBody("Nov", "50.00", pf, food, "2026-11-01", "2026-11-20"));
    api.createGroup(ana, api.variableBody("Dez", "70.00", pf, food, "2026-12-01", "2026-12-05"));

    Map<String, List<String>> expected =
        Map.of(
            "",
            List.of(
                "1500.00 -> 1500.00",
                "1500.00 -> 1870.00",
                "1870.00 -> 1520.00",
                "1520.00 -> 1450.00",
                "1450.00 -> 1450.00",
                "1450.00 -> 1450.00"),
            "&holderType=PF",
            List.of(
                "1000.00 -> 1000.00",
                "1000.00 -> 1370.00",
                "1370.00 -> 1220.00",
                "1220.00 -> 1150.00",
                "1150.00 -> 1150.00",
                "1150.00 -> 1150.00"),
            "&holderType=PJ",
            List.of(
                "500.00 -> 500.00",
                "500.00 -> 500.00",
                "500.00 -> 300.00",
                "300.00 -> 300.00",
                "300.00 -> 300.00",
                "300.00 -> 300.00"));
    for (Map.Entry<String, List<String>> scope : expected.entrySet()) {
      Map<String, String> fromSeptember = balancesByMonth("2026-09", 6, scope.getKey());
      assertThat(fromSeptember.values()).containsExactlyElementsOf(scope.getValue());
      for (String from : new String[] {"2026-10", "2026-11", "2027-01"}) {
        Map<String, String> other = balancesByMonth(from, 2, scope.getKey());
        other.forEach(
            (month, balances) ->
                assertThat(balances)
                    .as("%s a partir de %s%s", month, from, scope.getKey())
                    .isEqualTo(fromSeptember.get(month)));
      }
    }

    // O atrasado aparece no dia de hoje e a curva fecha como o mês.
    JsonNode november = api.get(ana, "/cashflow/daily?month=2026-11");
    assertThat(november.get("openingBalance").asText()).isEqualTo("1870.00");
    assertThat(november.get("days").get(0).get("date").asText()).isEqualTo("2026-11-10");
    assertThat(november.get("days").get(0).get("expense").asText()).isEqualTo("300.00");
    assertThat(november.get("days").get(0).get("projectedBalance").asText()).isEqualTo("1570.00");
    assertThat(lastDay(november)).isEqualTo("1520.00");
    JsonNode december = api.get(ana, "/cashflow/daily?month=2026-12");
    assertThat(december.get("openingBalance").asText()).isEqualTo("1520.00");
    assertThat(lastDay(december)).isEqualTo("1450.00");

    // Mês passado: curva realizada, do primeiro ao último dia.
    JsonNode october = api.get(ana, "/cashflow/daily?month=2026-10");
    assertThat(october.get("openingBalance").asText()).isEqualTo("1500.00");
    assertThat(october.get("days").size()).isEqualTo(31);
    assertThat(october.get("days").get(4).get("income").asText()).isEqualTo("400.00");
    assertThat(october.get("days").get(14).get("expense").asText()).isEqualTo("30.00");
    assertThat(lastDay(october)).isEqualTo("1870.00");
  }

  @Test
  void saldoRealizadoMaisOsMovimentosAteHojeFechaComOsSaldos() throws Exception {
    long pf = checkingWithOpening(ana, "Conta PF", "1000.00", true);
    long pj = checkingPj("Conta PJ", "500.00");
    long outside = checkingWithOpening(ana, "Reserva", "900.00", false);
    long linked = api.cardOn(ana, "Visa", 10, 17, pf).get("id").asLong();
    long crediario = storeCredit(ana, "Loja X");
    api.createGroup(ana, api.variableBody("TV", "500.00", linked, food, "2026-10-02", null));
    api.payInvoice(ana, linked, "2026-10", "200.00", "2026-10-12").andExpect(status().isCreated());
    pay(api.variableBody("Livro", "25.00", linked, food, "2026-11-02", null), "2026-11-03", null);
    pay(
        api.variableBody("Sofá", "120.00", crediario, food, "2026-10-01", "2026-11-05"),
        "2026-11-05",
        pj);
    api.transfer(ana, pf, pj, "300.00", "2026-10-20");
    api.transfer(ana, pj, outside, "45.00", "2026-11-09");
    api.transfer(ana, outside, pf, "10.00", "2026-10-30");

    for (HolderType holder : new HolderType[] {null, HolderType.PF, HolderType.PJ}) {
      String query = holder == null ? "" : "?holderType=" + holder;
      BigDecimal total = new BigDecimal(api.get(ana, "/balances" + query).get("total").asText());
      for (String first : new String[] {"2026-10-01", "2026-10-13", "2026-11-05"}) {
        BalanceService.Realized realized =
            balanceService.realized(
                ana.id(), holder, LocalDate.parse(first), LocalDate.parse("2026-11-10"));
        BigDecimal closing =
            realized.days().values().stream()
                .map(CashflowService.DailyMovement::net)
                .reduce(realized.openingBalance(), BigDecimal::add);
        assertThat(closing).as("%s desde %s", holder, first).isEqualByComparingTo(total);
      }
    }
  }

  private static String lastDay(JsonNode daily) {
    JsonNode days = daily.get("days");
    return days.get(days.size() - 1).get("projectedBalance").asText();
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
