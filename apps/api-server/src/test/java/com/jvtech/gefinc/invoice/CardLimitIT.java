package com.jvtech.gefinc.invoice;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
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
 * Limite de crédito nos cartões: cálculo de limite comprometido e disponível em /accounts e
 * faturas.
 */
class CardLimitIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private long shopping;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    shopping = api.category(ana, "Compras");
  }

  private long cardWithLimit(TestUser user, String name, String creditLimit) throws Exception {
    long bank = api.checking(user, "Banco de " + name);
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("name", name);
    body.put("type", "CREDIT_CARD");
    body.put("closingDay", 10);
    body.put("dueDay", 17);
    body.put("bankAccountId", bank);
    if (creditLimit != null) {
      body.put("creditLimit", creditLimit);
    }
    return api.postAccount(user, body).get("id").asLong();
  }

  private JsonNode installmentPurchase(
      TestUser user, long cardId, String description, String total, int installments)
      throws Exception {
    Map<String, Object> body =
        api.groupBody("INSTALLMENT", description, total, cardId, shopping, "2026-11-12", null);
    body.put("totalInstallments", installments);
    return api.createGroup(user, body);
  }

  @Test
  void compraParceladaPagamentoParcialQuitacaoEDesfazerAtualizamOLimiteComprometido()
      throws Exception {
    long card = cardWithLimit(ana, "Nubank", "2000.00");

    // Compra parcelada em 12x de R$ 100,00 (total R$ 1.200,00).
    installmentPurchase(ana, card, "Notebook", "1200.00", 12);

    // Todas as 12 parcelas comprometem o limite imediatamente.
    api.call(ana, HttpMethod.GET, "/accounts/" + card, null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.creditLimit").value("2000.00"))
        .andExpect(jsonPath("$.usedLimit").value("1200.00"))
        .andExpect(jsonPath("$.availableLimit").value("800.00"));

    // Fatura do primeiro mês (2026-12) também devolve o limite global do cartão.
    api.call(ana, HttpMethod.GET, "/accounts/" + card + "/invoices/2026-12", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.total").value("100.00"))
        .andExpect(jsonPath("$.creditLimit").value("2000.00"))
        .andExpect(jsonPath("$.usedLimit").value("1200.00"))
        .andExpect(jsonPath("$.availableLimit").value("800.00"));

    // Pagamento parcial de R$ 40,00 na fatura de 2026-12 libera R$ 40,00 imediatamente.
    api.payInvoice(ana, card, "2026-12", "40.00", "2026-12-10")
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.usedLimit").value("1160.00"))
        .andExpect(jsonPath("$.availableLimit").value("840.00"));

    // Quitação integral do restante (R$ 60,00) reduz usedLimit para R$ 1.100,00.
    JsonNode settled =
        api.json(
            api.settleInvoice(ana, card, "2026-12", "2026-12-17")
                .andExpect(status().isCreated())
                .andExpect(matchesContract())
                .andExpect(jsonPath("$.usedLimit").value("1100.00"))
                .andExpect(jsonPath("$.availableLimit").value("900.00")));

    // Desfazer o pagamento de quitação (R$ 60,00) recompõe o comprometimento.
    long secondPaymentId = settled.get("payments").get(1).get("id").asLong();
    api.call(ana, HttpMethod.DELETE, "/invoice-payments/" + secondPaymentId, null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.usedLimit").value("1160.00"))
        .andExpect(jsonPath("$.availableLimit").value("840.00"));

    // GET /accounts em lote reflete exatamente o mesmo valor.
    api.call(ana, HttpMethod.GET, "/accounts", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$[?(@.id==" + card + ")].usedLimit").value("1160.00"))
        .andExpect(jsonPath("$[?(@.id==" + card + ")].availableLimit").value("840.00"));
  }

  @Test
  void itemPagoIndividualmenteReduzOLimiteComprometido() throws Exception {
    long card = cardWithLimit(ana, "Inter", "1000.00");
    JsonNode purchase = api.decemberPurchase(ana, card, shopping, "Monitor", "450.00");
    long txId = purchase.get("transactions").get(0).get("id").asLong();

    api.call(ana, HttpMethod.GET, "/accounts/" + card, null)
        .andExpect(jsonPath("$.usedLimit").value("450.00"))
        .andExpect(jsonPath("$.availableLimit").value("550.00"));

    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + txId + "/pay",
            Map.of("paymentDate", "2026-12-05"))
        .andExpect(status().isOk());

    api.call(ana, HttpMethod.GET, "/accounts/" + card, null)
        .andExpect(jsonPath("$.usedLimit").value("0.00"))
        .andExpect(jsonPath("$.availableLimit").value("1000.00"));
  }

  @Test
  void cartaoSemLimiteCalculaUsedLimitEDeixaCreditEAvailableAusentes() throws Exception {
    long card = cardWithLimit(ana, "Sem limite", null);
    api.decemberPurchase(ana, card, shopping, "Mercado", "250.00");

    api.call(ana, HttpMethod.GET, "/accounts/" + card, null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.creditLimit").doesNotExist())
        .andExpect(jsonPath("$.usedLimit").value("250.00"))
        .andExpect(jsonPath("$.availableLimit").doesNotExist());

    api.call(ana, HttpMethod.GET, "/accounts/" + card + "/invoices/2026-12", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.creditLimit").doesNotExist())
        .andExpect(jsonPath("$.usedLimit").value("250.00"))
        .andExpect(jsonPath("$.availableLimit").doesNotExist());
  }

  @Test
  void limiteExcedidoRetornaAvailableLimitNegativo() throws Exception {
    long card = cardWithLimit(ana, "Cartão Estourado", "500.00");
    api.decemberPurchase(ana, card, shopping, "Viagem", "750.00");

    api.call(ana, HttpMethod.GET, "/accounts/" + card, null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.creditLimit").value("500.00"))
        .andExpect(jsonPath("$.usedLimit").value("750.00"))
        .andExpect(jsonPath("$.availableLimit").value("-250.00"));

    api.call(ana, HttpMethod.GET, "/accounts/" + card + "/invoices/2026-12", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.availableLimit").value("-250.00"));
  }

  @Test
  void isolamentoEntreUsuariosNoCalculoDeLimite() throws Exception {
    TestUser bruno = new TestUsers(mockMvc, objectMapper).registerAndLogin("bruno@example.com");
    long brunoShopping = api.category(bruno, "Compras");

    long anaCard = cardWithLimit(ana, "Cartão Ana", "1000.00");
    long brunoCard = cardWithLimit(bruno, "Cartão Bruno", "1000.00");

    api.decemberPurchase(ana, anaCard, shopping, "Compra Ana", "300.00");
    api.decemberPurchase(bruno, brunoCard, brunoShopping, "Compra Bruno", "800.00");

    api.call(ana, HttpMethod.GET, "/accounts/" + anaCard, null)
        .andExpect(jsonPath("$.usedLimit").value("300.00"))
        .andExpect(jsonPath("$.availableLimit").value("700.00"));

    api.call(bruno, HttpMethod.GET, "/accounts/" + brunoCard, null)
        .andExpect(jsonPath("$.usedLimit").value("800.00"))
        .andExpect(jsonPath("$.availableLimit").value("200.00"));
  }
}
