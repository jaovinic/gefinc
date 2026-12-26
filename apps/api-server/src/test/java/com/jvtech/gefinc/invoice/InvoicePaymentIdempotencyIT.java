package com.jvtech.gefinc.invoice;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

/** Reenviar a mesma Idempotency-Key de um pagamento de fatura não cria um segundo pagamento. */
class InvoicePaymentIdempotencyIT extends IntegrationTestBase {

  private static final String REPLAYED = "Idempotent-Replayed";

  private TestApi api;
  private TestUsers users;
  private TestUser ana;
  private long card;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    card = cardWithPurchase(ana);
  }

  private long cardWithPurchase(TestUser user) throws Exception {
    long id = api.card(user, "Nubank", 10, 17);
    api.decemberPurchase(user, id, api.category(user, "Compras"), "Notebook", "1000.00");
    return id;
  }

  private static String payPath(long accountId, String month) {
    return "/accounts/" + accountId + "/invoices/" + month + "/payments";
  }

  private static String settlePath(long accountId, String month) {
    return payPath(accountId, month) + "/settle";
  }

  private static Map<String, Object> pay(String amount) {
    return Map.of("amount", amount, "paidAt", "2026-12-10");
  }

  private static Map<String, Object> settle() {
    return Map.of("paidAt", "2026-12-17");
  }

  private ResultActions send(TestUser user, String path, String key, Object body) throws Exception {
    MockHttpServletRequestBuilder builder =
        MockMvcRequestBuilders.request(HttpMethod.POST, path)
            .header(HttpHeaders.AUTHORIZATION, user.bearer())
            .contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(body));
    if (key != null) {
      builder.header("Idempotency-Key", key);
    }
    return mockMvc.perform(builder);
  }

  private static String newKey() {
    return UUID.randomUUID().toString();
  }

  private int payments() {
    return jdbc.queryForObject("SELECT count(*) FROM invoice_payments", Integer.class);
  }

  private void assertReplaysWithoutDuplicating(String path, Map<String, Object> body)
      throws Exception {
    String key = newKey();
    String first =
        send(ana, path, key, body)
            .andExpect(status().isCreated())
            .andExpect(matchesContract())
            .andExpect(header().doesNotExist(REPLAYED))
            .andReturn()
            .getResponse()
            .getContentAsString();
    String second =
        send(ana, path, key, body)
            .andExpect(status().isCreated())
            .andExpect(matchesContract())
            .andExpect(header().string(REPLAYED, "true"))
            .andReturn()
            .getResponse()
            .getContentAsString();

    assertThat(objectMapper.readTree(second)).isEqualTo(objectMapper.readTree(first));
    assertThat(payments()).isEqualTo(1);
  }

  @Test
  void repetirOPagamentoParcialDevolveARespostaOriginal() throws Exception {
    assertReplaysWithoutDuplicating(payPath(card, "2026-12"), pay("300.00"));
  }

  @Test
  void repetirAQuitacaoDevolveARespostaOriginalENaoUm409() throws Exception {
    assertReplaysWithoutDuplicating(settlePath(card, "2026-12"), settle());
  }

  @Test
  void mesmoValorComChavesDiferentesSaoDoisPagamentos() throws Exception {
    send(ana, payPath(card, "2026-12"), newKey(), pay("300.00")).andExpect(status().isCreated());
    send(ana, payPath(card, "2026-12"), newKey(), pay("300.00")).andExpect(status().isCreated());

    assertThat(payments()).isEqualTo(2);
  }

  @Test
  void mesmaChaveComOutroCorpoMesOuRotaERecusadaSemNovoPagamento() throws Exception {
    String key = newKey();
    send(ana, payPath(card, "2026-12"), key, pay("300.00")).andExpect(status().isCreated());

    for (ResultActions reused :
        new ResultActions[] {
          send(ana, payPath(card, "2026-12"), key, pay("301.00")),
          send(ana, payPath(card, "2027-01"), key, pay("300.00")),
          send(ana, settlePath(card, "2026-12"), key, settle())
        }) {
      reused
          .andExpect(status().isUnprocessableEntity())
          .andExpect(matchesContract())
          .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
    }
    assertThat(payments()).isEqualTo(1);
  }

  @Test
  void recusaRepetidaComAMesmaChaveDevolveAMesmaRecusa() throws Exception {
    String key = newKey();
    send(ana, payPath(card, "2026-12"), key, pay("1500.00"))
        .andExpect(status().isConflict())
        .andExpect(header().doesNotExist(REPLAYED));

    send(ana, payPath(card, "2026-12"), key, pay("1500.00"))
        .andExpect(status().isConflict())
        .andExpect(matchesContract())
        .andExpect(header().string(REPLAYED, "true"))
        .andExpect(jsonPath("$.code").value("INVOICE_BALANCE_VIOLATION"));
    assertThat(payments()).isZero();
  }

  @Test
  void semCabecalhoCadaEnvioContaEChaveQueNaoEUuidERecusada() throws Exception {
    send(ana, payPath(card, "2026-12"), null, pay("300.00")).andExpect(status().isCreated());
    send(ana, payPath(card, "2026-12"), null, pay("300.00")).andExpect(status().isCreated());
    send(ana, payPath(card, "2026-12"), "nao-e-uuid", pay("300.00"))
        .andExpect(status().isBadRequest());

    assertThat(payments()).isEqualTo(2);
  }

  @Test
  void aChaveValePorUsuarioENaoRevelaAFaturaAlheia() throws Exception {
    TestUser bob = users.registerAndLogin("bob@example.com");
    long bobCard = cardWithPurchase(bob);
    String onAnaPath = newKey();
    String onOwnCard = newKey();
    send(ana, payPath(card, "2026-12"), onAnaPath, pay("300.00")).andExpect(status().isCreated());
    send(ana, payPath(card, "2026-12"), onOwnCard, pay("200.00")).andExpect(status().isCreated());

    send(bob, payPath(card, "2026-12"), onAnaPath, pay("300.00"))
        .andExpect(status().isNotFound())
        .andExpect(header().doesNotExist(REPLAYED));
    send(bob, payPath(bobCard, "2026-12"), onOwnCard, pay("200.00"))
        .andExpect(status().isCreated())
        .andExpect(header().doesNotExist(REPLAYED))
        .andExpect(jsonPath("$.remaining").value("800.00"));

    assertThat(payments()).isEqualTo(3);
  }
}
