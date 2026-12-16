package com.jvtech.gefinc.simulation;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.dashboard.BalanceService;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import com.jvtech.gefinc.transaction.TransactionGroupRepository;
import com.jvtech.gefinc.transaction.TransactionRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

class PurchaseSimulationIT extends IntegrationTestBase {

  @Autowired private TransactionRepository transactions;
  @Autowired private TransactionGroupRepository groups;
  @Autowired private BalanceService balanceService;

  private TestApi api;
  private TestUser ana;
  private TestUser bia;
  private long checking;
  private long card;
  private long salary;
  private long food;
  private long leisure;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-10T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana-sim@example.com");
    bia = users.registerAndLogin("bia-sim@example.com");

    Map<String, Object> checkingBody = new HashMap<>();
    checkingBody.put("name", "Itaú");
    checkingBody.put("type", "CHECKING");
    checkingBody.put("holderType", "PF");
    checkingBody.put("openingBalance", "3000.00");
    checkingBody.put("includeInBalance", true);
    checking = api.postAccount(ana, checkingBody).get("id").asLong();

    Map<String, Object> cardBody = new HashMap<>();
    cardBody.put("name", "Nubank");
    cardBody.put("type", "CREDIT_CARD");
    cardBody.put("closingDay", 10);
    cardBody.put("dueDay", 17);
    cardBody.put("bankAccountId", checking);
    cardBody.put("creditLimit", "1000.00");
    card = api.postAccount(ana, cardBody).get("id").asLong();

    salary = api.category(ana, "Salário");
    food = api.category(ana, "Alimentação");
    leisure = api.category(ana, "Lazer");

    // Salário mensal de R$ 5.000,00 (já vencido no dia 5 -> auto-liquidado).
    api.createGroup(
        ana, api.fixedBody("Salário", "5000.00", checking, salary, "2026-11-05", "2026-11-05"));
  }

  @Test
  void simulacaoAVistaSafeNaoPersisteDadosENaoAlteraSaldo() throws Exception {
    long txCountBefore = transactions.count();
    long groupCountBefore = groups.count();
    BigDecimal balanceBefore = balanceService.balances(ana.id(), null).total();

    Map<String, Object> body =
        Map.of(
            "amount",
            "400.00",
            "installments",
            1,
            "accountId",
            checking,
            "categoryId",
            food,
            "purchaseDate",
            "2026-11-10",
            "description",
            "Supermercado");

    api.call(ana, HttpMethod.POST, "/simulations/purchase", body)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.verdict").value("SAFE"))
        .andExpect(jsonPath("$.cardLimitImpact").doesNotExist())
        .andExpect(jsonPath("$.installments.length()").value(1))
        .andExpect(jsonPath("$.installments[0].dueDate").value("2026-11-10"))
        .andExpect(jsonPath("$.cashflowImpact.affectsBalance").value(true))
        .andExpect(jsonPath("$.cashflowImpact.goesNegative").value(false))
        .andExpect(jsonPath("$.incomeCommitmentImpact.verdict").value("SAFE"));

    assertThat(transactions.count()).isEqualTo(txCountBefore);
    assertThat(groups.count()).isEqualTo(groupCountBefore);
    assertThat(balanceService.balances(ana.id(), null).total()).isEqualByComparingTo(balanceBefore);
  }

  @Test
  void simulacaoParceladaNoCartaoAvaliaLimiteEFaturas() throws Exception {
    // Gasto existente de R$ 600,00 no cartão.
    api.createGroup(
        ana, api.variableBody("Compra anterior", "600.00", card, leisure, "2026-11-05", null));

    // Simula compra de R$ 500,00 em 3x no dia 11 (após fechamento dia 10 -> 1ª fatura em dez/17).
    // 600 + 500 = 1100 > limite 1000 -> EXCEEDED -> RISK.
    Map<String, Object> body =
        Map.of(
            "amount",
            "500.00",
            "installments",
            3,
            "accountId",
            card,
            "categoryId",
            leisure,
            "purchaseDate",
            "2026-11-11",
            "description",
            "Console");

    api.call(ana, HttpMethod.POST, "/simulations/purchase", body)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.verdict").value("RISK"))
        .andExpect(jsonPath("$.cardLimitImpact.status").value("EXCEEDED"))
        .andExpect(jsonPath("$.cardLimitImpact.usedBefore").value("600.00"))
        .andExpect(jsonPath("$.cardLimitImpact.usedAfter").value("1100.00"))
        .andExpect(jsonPath("$.installments.length()").value(3))
        .andExpect(jsonPath("$.installments[0].dueDate").value("2026-12-17"))
        .andExpect(jsonPath("$.installments[0].amount").value("166.68"))
        .andExpect(jsonPath("$.installments[1].amount").value("166.66"))
        .andExpect(jsonPath("$.installments[2].amount").value("166.66"));
  }

  @Test
  void orcamentoConsideraTransactionSplitExistente() throws Exception {
    // Define orçamento padrão de R$ 500,00 para Alimentação.
    api.call(ana, HttpMethod.PUT, "/budgets/" + food, Map.of("limitAmount", "500.00"))
        .andExpect(status().isOk());

    // Lançamento dividido (TransactionSplit): R$ 350,00 em Alimentação + R$ 150,00 em Lazer.
    Map<String, Object> splitBody =
        api.variableBody("Compra mista", "500.00", checking, food, "2026-11-08", "2026-11-08");
    splitBody.put(
        "splits",
        List.of(
            Map.of("categoryId", food, "amount", "350.00"),
            Map.of("categoryId", leisure, "amount", "150.00")));
    api.createGroup(ana, splitBody);

    // Simula + R$ 200,00 em Alimentação -> 350 + 200 = 550 > 500 -> EXCEEDED -> RISK.
    Map<String, Object> body =
        Map.of(
            "amount",
            "200.00",
            "installments",
            1,
            "accountId",
            checking,
            "categoryId",
            food,
            "purchaseDate",
            "2026-11-10");

    api.call(ana, HttpMethod.POST, "/simulations/purchase", body)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.verdict").value("RISK"))
        .andExpect(jsonPath("$.budgetImpact.worstStatus").value("EXCEEDED"))
        .andExpect(jsonPath("$.budgetImpact.months[0].spentBefore").value("350.00"))
        .andExpect(jsonPath("$.budgetImpact.months[0].spentAfter").value("550.00"));
  }

  @Test
  void contaExcluidaDoSaldoNaoAlteraSaldoProjetado() throws Exception {
    Map<String, Object> reserveBody = new HashMap<>();
    reserveBody.put("name", "Reserva");
    reserveBody.put("type", "CHECKING");
    reserveBody.put("holderType", "PF");
    reserveBody.put("openingBalance", "10000.00");
    reserveBody.put("includeInBalance", false);
    long reserve = api.postAccount(ana, reserveBody).get("id").asLong();

    Map<String, Object> body =
        Map.of(
            "amount",
            "20000.00",
            "installments",
            1,
            "accountId",
            reserve,
            "categoryId",
            leisure,
            "purchaseDate",
            "2026-11-10");

    api.call(ana, HttpMethod.POST, "/simulations/purchase", body)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.cashflowImpact.affectsBalance").value(false))
        .andExpect(jsonPath("$.cashflowImpact.goesNegative").value(false));
  }

  @Test
  void isolaRecursosEntreUsuariosEValidaEntrada() throws Exception {
    // Sem autenticação -> 401.
    mockMvc
        .perform(
            post("/simulations/purchase")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of("amount", "100.00", "accountId", checking, "categoryId", food))))
        .andExpect(status().isUnauthorized());

    // Bia tentando simular com conta da Ana -> 404.
    long biaFood = api.category(bia, "Alimentação");
    api.call(
            bia,
            HttpMethod.POST,
            "/simulations/purchase",
            Map.of("amount", "100.00", "accountId", checking, "categoryId", biaFood))
        .andExpect(status().isNotFound());

    // Bia tentando simular com conta própria e categoria da Ana -> 404.
    long biaChecking = api.checking(bia, "Bradesco");
    api.call(
            bia,
            HttpMethod.POST,
            "/simulations/purchase",
            Map.of("amount", "100.00", "accountId", biaChecking, "categoryId", food))
        .andExpect(status().isNotFound());

    // Categoria de receita -> 422.
    api.call(
            ana,
            HttpMethod.POST,
            "/simulations/purchase",
            Map.of("amount", "100.00", "accountId", checking, "categoryId", salary))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  void compra24xNoCartaoVirandoOMesRespeitaLimiteDe24MesesNoFluxoDeCaixa() throws Exception {
    // Compra dia 11 (após fechamento dia 10) em 24x: 1ª parcela em dez/2026 e 24ª em nov/2028
    // (25 meses a partir do mês corrente nov/2026). A projeção deve limitar em MAX_MONTHS = 24.
    Map<String, Object> body =
        Map.of(
            "amount",
            "480.00",
            "installments",
            24,
            "accountId",
            card,
            "categoryId",
            leisure,
            "purchaseDate",
            "2026-11-11",
            "description",
            "Curso longo");

    api.call(ana, HttpMethod.POST, "/simulations/purchase", body)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.installments.length()").value(24))
        .andExpect(jsonPath("$.installments[0].referenceMonth").value("2026-12"))
        .andExpect(jsonPath("$.installments[23].referenceMonth").value("2028-11"))
        .andExpect(jsonPath("$.cashflowImpact.monthsCount").value(24))
        .andExpect(jsonPath("$.cashflowImpact.months.length()").value(24));
  }
}
