package com.jvtech.gefinc.account;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * Fluxos ponta a ponta do tipo de conta {@code STORE_CREDIT} (Crediário): cadastro, restrições,
 * pagamento com escolha da conta pagadora, impacto em saldos/dashboard/faturas, estorno e proteção
 * contra exclusão da conta pagadora.
 */
class StoreCreditIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private TestUser bruno;
  private long itau;
  private long wallet;
  private long card;
  private long crediario;
  private long salary;
  private long shopping;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    bruno = users.registerAndLogin("bruno@example.com");
    itau = api.checking(ana, "Itaú");
    wallet = api.cash(ana, "Carteira");
    card = api.cardOn(ana, "Nubank", 10, 17, itau).get("id").asLong();
    crediario = api.storeCredit(ana, "Casas Bahia");
    salary = api.category(ana, "Salário");
    shopping = api.category(ana, "Compras");
  }

  @Test
  void cadastraCrediarioComIconePadraoESemCamposProibidos() throws Exception {
    Map<String, Object> body = Map.of("name", "Loja do Bairro", "type", "STORE_CREDIT");
    api.call(ana, HttpMethod.POST, "/accounts", body)
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.name").value("Loja do Bairro"))
        .andExpect(jsonPath("$.type").value("STORE_CREDIT"))
        .andExpect(jsonPath("$.icon").value("shopping-bag"))
        .andExpect(jsonPath("$.openingBalance").value("0.00"))
        .andExpect(jsonPath("$.holderType").doesNotExist())
        .andExpect(jsonPath("$.bankAccountId").doesNotExist())
        .andExpect(jsonPath("$.closingDay").doesNotExist())
        .andExpect(jsonPath("$.dueDay").doesNotExist());
  }

  @Test
  void rejeitaCamposProibidosEmCrediario() throws Exception {
    api.call(
            ana,
            HttpMethod.POST,
            "/accounts",
            Map.of("name", "Cred 1", "type", "STORE_CREDIT", "bankAccountId", itau))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='bankAccountId')]").isNotEmpty());

    api.call(
            ana,
            HttpMethod.POST,
            "/accounts",
            Map.of("name", "Cred 2", "type", "STORE_CREDIT", "holderType", "PF"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='holderType')]").isNotEmpty());

    api.call(
            ana,
            HttpMethod.POST,
            "/accounts",
            Map.of("name", "Cred 3", "type", "STORE_CREDIT", "closingDay", 10, "dueDay", 17))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='closingDay')]").isNotEmpty())
        .andExpect(jsonPath("$.errors[?(@.field=='dueDay')]").isNotEmpty());

    api.call(
            ana,
            HttpMethod.POST,
            "/accounts",
            Map.of("name", "Cred 4", "type", "STORE_CREDIT", "openingBalance", "100.00"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='openingBalance')]").isNotEmpty());
  }

  @Test
  void rejeitaReceitaEPayNowETransferenciaEmCrediario() throws Exception {
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups",
            api.variableBody("Reembolso", "100.00", crediario, salary, "2026-11-10", "2026-11-10"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='accountId')]").isNotEmpty());

    Map<String, Object> payNowBody =
        api.variableBody("Geladeira", "200.00", crediario, shopping, "2026-11-10", "2026-11-10");
    payNowBody.put("payNow", true);
    api.call(ana, HttpMethod.POST, "/transaction-groups", payNowBody)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='payNow')]").isNotEmpty());

    api.call(
            ana,
            HttpMethod.POST,
            "/transfers",
            api.transferBody(crediario, itau, "50.00", "2026-11-10"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='fromAccountId')]").isNotEmpty());

    api.call(
            ana,
            HttpMethod.POST,
            "/transfers",
            api.transferBody(itau, crediario, "50.00", "2026-11-10"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='toAccountId')]").isNotEmpty());
  }

  @Test
  void validaContaPagadoraNaBaixaDeCrediarioERejeitaEmOutrosTipos() throws Exception {
    long brunoBank = api.checking(bruno, "Bradesco");
    long inactiveBank = api.checking(ana, "Banco Inativo");
    api.updateAccount(ana, inactiveBank, Map.of("active", false)).andExpect(status().isOk());

    JsonNode credGroup =
        api.createGroup(
            ana,
            api.variableBody("Fogão", "300.00", crediario, shopping, "2026-11-01", "2026-11-10"));
    long credTxId = credGroup.get("transactions").get(0).get("id").asLong();

    // Ausente -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + credTxId + "/pay",
            Map.of("paymentDate", "2026-11-10"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='paidFromAccountId')]").isNotEmpty());

    // Conta de outro usuário -> 404
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + credTxId + "/pay",
            Map.of("paymentDate", "2026-11-10", "paidFromAccountId", brunoBank))
        .andExpect(status().isNotFound())
        .andExpect(matchesContract());

    // Conta pagadora que não guarda saldo (cartão ou crediário) -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + credTxId + "/pay",
            Map.of("paymentDate", "2026-11-10", "paidFromAccountId", card))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='paidFromAccountId')]").isNotEmpty());

    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + credTxId + "/pay",
            Map.of("paymentDate", "2026-11-10", "paidFromAccountId", crediario))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='paidFromAccountId')]").isNotEmpty());

    // Conta pagadora inativa -> 422 ACCOUNT_INACTIVE
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + credTxId + "/pay",
            Map.of("paymentDate", "2026-11-10", "paidFromAccountId", inactiveBank))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("ACCOUNT_INACTIVE"))
        .andExpect(jsonPath("$.errors[?(@.field=='paidFromAccountId')]").isNotEmpty());

    // paidFromAccountId enviado em conta CHECKING -> 422
    JsonNode bankGroup =
        api.createGroup(
            ana, api.variableBody("Mercado", "50.00", itau, shopping, "2026-11-01", "2026-11-10"));
    long bankTxId = bankGroup.get("transactions").get(0).get("id").asLong();
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + bankTxId + "/pay",
            Map.of("paymentDate", "2026-11-10", "paidFromAccountId", wallet))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.errors[?(@.field=='paidFromAccountId')]").isNotEmpty());
  }

  @Test
  void pagamentoDebitaContaPagadoraSemDuplicarNoDashboardEProtegeContraExclusao() throws Exception {
    // Parcelado em 2x no crediário (10/11 e 10/12)
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("description", "TV 50 pol");
    body.put("recurrenceType", "INSTALLMENT");
    body.put("totalAmount", "1000.00");
    body.put("totalInstallments", 2);
    body.put("accountId", crediario);
    body.put("categoryId", shopping);
    body.put("purchaseDate", "2026-11-01");
    body.put("firstDueDate", "2026-11-10");
    JsonNode group = api.createGroup(ana, body);
    assertThat(group.get("transactions")).hasSize(2);
    long p1 = group.get("transactions").get(0).get("id").asLong();
    long p2 = group.get("transactions").get(1).get("id").asLong();

    // Paga a 1ª parcela hoje (10/11) usando a Carteira (CASH)
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + p1 + "/pay",
            Map.of("paymentDate", "2026-11-10", "paidFromAccountId", wallet))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.status").value("PAID"))
        .andExpect(jsonPath("$.paidFromAccountId").value(wallet));

    // Paga a 2ª parcela com data futura (15/11) usando o Itaú (não debita hoje 10/11)
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + p2 + "/pay",
            Map.of("paymentDate", "2026-11-15", "paidFromAccountId", itau))
        .andExpect(status().isOk())
        .andExpect(matchesContract());

    // Balances: Carteira = -500.00, Itaú = 0.00, total = -500.00, unlinkedCardPayments = 0.00
    JsonNode balances =
        api.json(
            api.call(ana, HttpMethod.GET, "/balances", null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    assertThat(balances.get("accounts")).hasSize(2);
    assertThat(balances.get("total").asText()).isEqualTo("-500.00");
    assertThat(balances.get("unlinkedCardPayments").asText()).isEqualTo("0.00");
    assertThat(api.balanceOf(ana, wallet)).isEqualTo("-500.00");
    assertThat(api.balanceOf(ana, itau)).isEqualTo("0.00");

    // Dashboard de 2026-11: totalMonth = 500.00, totalPaid = 500.00, byCard vazio, byStoreCredit
    // com Casas Bahia = 500.00
    JsonNode dash =
        api.json(
            api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    assertThat(dash.get("totalMonth").asText()).isEqualTo("500.00");
    assertThat(dash.get("totalPaid").asText()).isEqualTo("500.00");
    assertThat(dash.get("byCard")).isEmpty();
    assertThat(dash.get("byStoreCredit")).hasSize(1);
    assertThat(dash.get("byStoreCredit").get(0).get("accountId").asLong()).isEqualTo(crediario);
    assertThat(dash.get("byStoreCredit").get(0).get("name").asText()).isEqualTo("Casas Bahia");
    assertThat(dash.get("byStoreCredit").get(0).get("amount").asText()).isEqualTo("500.00");

    // Faturas: crediário não é cartão (404 em /invoices e ausente em /invoices/projection)
    api.call(ana, HttpMethod.GET, "/accounts/" + crediario + "/invoices/2026-11", null)
        .andExpect(status().isNotFound())
        .andExpect(matchesContract());
    JsonNode projection =
        api.json(
            api.call(ana, HttpMethod.GET, "/invoices/projection?from=2026-11&months=3", null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    for (JsonNode c : projection.get("cards")) {
      assertThat(c.get("accountId").asLong()).isNotEqualTo(crediario);
    }

    // Carteira usada como paidFromAccountId está protegida contra exclusão
    api.call(ana, HttpMethod.GET, "/accounts/" + wallet + "/usage", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.canDelete").value(false))
        .andExpect(jsonPath("$.transactionCount").value(1));
    api.call(ana, HttpMethod.DELETE, "/accounts/" + wallet, null)
        .andExpect(status().isConflict())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("ACCOUNT_IN_USE"));

    // Inativa a Carteira e ainda permite estornar o pagamento (unpay)
    api.updateAccount(ana, wallet, Map.of("active", false)).andExpect(status().isOk());
    api.call(ana, HttpMethod.POST, "/transactions/" + p1 + "/unpay", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.status").value("PENDING"))
        .andExpect(jsonPath("$.paidFromAccountId").doesNotExist());

    // Saldo restaurado e Carteira liberada para exclusão
    assertThat(api.balanceOf(ana, wallet)).isEqualTo("0.00");
    api.call(ana, HttpMethod.GET, "/accounts/" + wallet + "/usage", null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.canDelete").value(true))
        .andExpect(jsonPath("$.transactionCount").value(0));
    api.call(ana, HttpMethod.DELETE, "/accounts/" + wallet, null).andExpect(status().isNoContent());
  }
}
