package com.jvtech.gefinc.transaction;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

class TransactionGroupAnticipateIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private TestUser bruno;
  private long checking;
  private long cash;
  private long card;
  private long storeCredit;
  private long shopping;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    bruno = users.registerAndLogin("bruno@example.com");
    checking = api.checking(ana, "Itaú");
    cash = api.account(ana, "Carteira", "CASH", null, null).get("id").asLong();
    Map<String, Object> cardBody = new LinkedHashMap<>();
    cardBody.put("name", "Nubank");
    cardBody.put("type", "CREDIT_CARD");
    cardBody.put("closingDay", 10);
    cardBody.put("dueDay", 17);
    cardBody.put("bankAccountId", checking);
    cardBody.put("creditLimit", "5000.00");
    card = api.postAccount(ana, cardBody).get("id").asLong();
    storeCredit = api.account(ana, "Crediário Loja", "STORE_CREDIT", null, null).get("id").asLong();
    shopping = api.category(ana, "Compras");
  }

  private JsonNode createInstallments(
      TestUser user, long account, String total, int count, String purchase, String firstDue)
      throws Exception {
    Map<String, Object> body =
        api.groupBody("INSTALLMENT", "Notebook", total, account, shopping, purchase, firstDue);
    body.put("totalInstallments", count);
    return api.createGroup(user, body);
  }

  private List<Long> txIds(JsonNode group, int... indexes) {
    List<Long> ids = new ArrayList<>();
    for (int idx : indexes) {
      ids.add(group.get("transactions").get(idx).get("id").asLong());
    }
    return ids;
  }

  private List<String> field(JsonNode group, String name) {
    List<String> values = new ArrayList<>();
    group.get("transactions").forEach(t -> values.add(t.get(name).asText()));
    return values;
  }

  @Test
  void cartaoAntecipacaoParcialComDescontoRecalculaParcelasETotalDoGrupo() throws Exception {
    // 4 parcelas de 100.00 em 2026-11-17, 2026-12-17, 2027-01-17, 2027-02-17
    JsonNode group = createInstallments(ana, card, "400.00", 4, "2026-11-05", null);
    long groupId = group.get("id").asLong();

    Map<String, Object> body =
        Map.of(
            "transactionIds", txIds(group, 2, 3),
            "targetReferenceMonth", "2026-11",
            "discountAmount", "15.00");

    JsonNode after =
        api.json(
            api.call(ana, HttpMethod.POST, "/transaction-groups/" + groupId + "/anticipate", body)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(after.get("totalAmount").asText()).isEqualTo("385.00");
    assertThat(field(after, "dueDate"))
        .containsExactly("2026-11-17", "2026-12-17", "2026-11-17", "2026-11-17");
    assertThat(field(after, "amount")).containsExactly("100.00", "100.00", "92.50", "92.50");
  }

  @Test
  void cartaoAntecipacaoTotalSemDescontoMoveTodasAsFuturasParaMesAlvo() throws Exception {
    JsonNode group = createInstallments(ana, card, "300.00", 3, "2026-11-05", null);
    long groupId = group.get("id").asLong();

    Map<String, Object> body =
        Map.of("transactionIds", txIds(group, 1, 2), "targetReferenceMonth", "2026-11");

    JsonNode after =
        api.json(
            api.call(ana, HttpMethod.POST, "/transaction-groups/" + groupId + "/anticipate", body)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(after.get("totalAmount").asText()).isEqualTo("300.00");
    assertThat(field(after, "dueDate")).containsExactly("2026-11-17", "2026-11-17", "2026-11-17");
    assertThat(field(after, "amount")).containsExactly("100.00", "100.00", "100.00");
  }

  @Test
  void crediarioAntecipacaoComESemDesconto() throws Exception {
    JsonNode group = createInstallments(ana, storeCredit, "300.00", 3, "2026-11-01", "2026-11-10");
    long groupId = group.get("id").asLong();

    Map<String, Object> body =
        Map.of(
            "transactionIds", txIds(group, 1, 2),
            "targetDueDate", "2026-11-15",
            "discountAmount", "10.00");

    JsonNode after =
        api.json(
            api.call(ana, HttpMethod.POST, "/transaction-groups/" + groupId + "/anticipate", body)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(after.get("totalAmount").asText()).isEqualTo("290.00");
    assertThat(field(after, "dueDate")).containsExactly("2026-11-10", "2026-11-15", "2026-11-15");
    assertThat(field(after, "amount")).containsExactly("100.00", "95.00", "95.00");
  }

  @Test
  void parcelaJaAntecipadaPodeSerAntecipadaNovamenteParaDataMaisProxima() throws Exception {
    JsonNode group = createInstallments(ana, card, "400.00", 4, "2026-11-05", null);
    long groupId = group.get("id").asLong();
    long fourthId = group.get("transactions").get(3).get("id").asLong();

    // 2027-02 -> 2026-12
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + groupId + "/anticipate",
            Map.of(
                "transactionIds", List.of(fourthId),
                "targetReferenceMonth", "2026-12",
                "discountAmount", "5.00"))
        .andExpect(status().isOk());

    // 2026-12 -> 2026-11
    JsonNode after =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/transaction-groups/" + groupId + "/anticipate",
                    Map.of(
                        "transactionIds", List.of(fourthId),
                        "targetReferenceMonth", "2026-11",
                        "discountAmount", "5.00"))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(after.get("totalAmount").asText()).isEqualTo("390.00");
    assertThat(after.get("transactions").get(3).get("dueDate").asText()).isEqualTo("2026-11-17");
    assertThat(after.get("transactions").get(3).get("amount").asText()).isEqualTo("90.00");
  }

  @Test
  void cartaoComDiaDeVencimento31AjustaParaUltimoDiaDeFevereiro() throws Exception {
    long card31 = api.card(ana, "Card31", 20, 31);
    // Compra 2027-01-10 -> fecha 2027-01-20 -> vence 2027-01-31; parcelas em jan, fev, mar, abr
    JsonNode group = createInstallments(ana, card31, "400.00", 4, "2027-01-10", null);
    long groupId = group.get("id").asLong();

    JsonNode after =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/transaction-groups/" + groupId + "/anticipate",
                    Map.of("transactionIds", txIds(group, 2, 3), "targetReferenceMonth", "2027-02"))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(after.get("transactions").get(2).get("dueDate").asText()).isEqualTo("2027-02-28");
    assertThat(after.get("transactions").get(3).get("dueDate").asText()).isEqualTo("2027-02-28");
  }

  @Test
  void bloqueia409ParaParcelaPagaQuitadaFaturaDestinoQuitadaEFaturaOrigemSobrepaga()
      throws Exception {
    JsonNode group = createInstallments(ana, card, "400.00", 4, "2026-11-05", null);
    long groupId = group.get("id").asLong();
    long p2 = group.get("transactions").get(1).get("id").asLong();
    long p3 = group.get("transactions").get(2).get("id").asLong();
    long p4 = group.get("transactions").get(3).get("id").asLong();

    // 1) Parcela paga individualmente -> 409
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + p4 + "/pay",
            Map.of("paymentDate", "2026-11-06"))
        .andExpect(status().isOk());

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + groupId + "/anticipate",
            Map.of("transactionIds", List.of(p4), "targetReferenceMonth", "2026-11"))
        .andExpect(status().isConflict());

    // 2) Fatura de destino (2026-11) quitada -> 409
    api.call(
            ana,
            HttpMethod.POST,
            "/accounts/" + card + "/invoices/2026-11/payments/settle",
            Map.of("paidAt", "2026-11-17"))
        .andExpect(status().isCreated());

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + groupId + "/anticipate",
            Map.of("transactionIds", List.of(p2), "targetReferenceMonth", "2026-11"))
        .andExpect(status().isConflict());

    // 3) Parcela quitada por pagamento de fatura (p3 em 2027-01) -> 409
    api.call(
            ana,
            HttpMethod.POST,
            "/accounts/" + card + "/invoices/2027-01/payments/settle",
            Map.of("paidAt", "2027-01-17"))
        .andExpect(status().isCreated());

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + groupId + "/anticipate",
            Map.of("transactionIds", List.of(p3), "targetReferenceMonth", "2026-12"))
        .andExpect(status().isConflict());

    // 4) Fatura de origem (2026-12) com pagamento parcial que ficaria sobrepaga -> 409
    // INVOICE_BALANCE_VIOLATION
    JsonNode invNov = api.get(ana, "/accounts/" + card + "/invoices/2026-11");
    long novPayId = invNov.get("payments").get(0).get("id").asLong();
    api.call(ana, HttpMethod.DELETE, "/invoice-payments/" + novPayId, null)
        .andExpect(status().isOk());

    api.call(
            ana,
            HttpMethod.POST,
            "/accounts/" + card + "/invoices/2026-12/payments",
            Map.of("amount", "50.00", "paidAt", "2026-12-05"))
        .andExpect(status().isCreated());

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + groupId + "/anticipate",
            Map.of("transactionIds", List.of(p2), "targetReferenceMonth", "2026-11"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("INVOICE_BALANCE_VIOLATION"));
  }

  @Test
  void validacoes422DeTipoGrupoContaCamposDatasEDesconto() throws Exception {
    // Grupo VARIABLE -> 422
    JsonNode varGroup =
        api.createGroup(
            ana, api.variableBody("Avulso", "100.00", card, shopping, "2026-11-05", null));
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + varGroup.get("id").asLong() + "/anticipate",
            Map.of("transactionIds", txIds(varGroup, 0), "targetReferenceMonth", "2026-10"))
        .andExpect(status().isUnprocessableEntity());

    // Conta CHECKING parcelada -> 422
    JsonNode checkingGroup =
        createInstallments(ana, checking, "200.00", 2, "2026-11-01", "2026-11-10");
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + checkingGroup.get("id").asLong() + "/anticipate",
            Map.of("transactionIds", txIds(checkingGroup, 1), "targetDueDate", "2026-11-05"))
        .andExpect(status().isUnprocessableEntity());

    // Conta CASH parcelada -> 422
    JsonNode cashGroup = createInstallments(ana, cash, "200.00", 2, "2026-11-01", "2026-11-10");
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cashGroup.get("id").asLong() + "/anticipate",
            Map.of("transactionIds", txIds(cashGroup, 1), "targetDueDate", "2026-11-05"))
        .andExpect(status().isUnprocessableEntity());

    JsonNode cardGroup = createInstallments(ana, card, "300.00", 3, "2026-11-05", null);
    long cardGroupId = cardGroup.get("id").asLong();
    long p2 = cardGroup.get("transactions").get(1).get("id").asLong();

    // Lista vazia -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cardGroupId + "/anticipate",
            Map.of("transactionIds", List.of(), "targetReferenceMonth", "2026-11"))
        .andExpect(status().isUnprocessableEntity());

    // Duplicado -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cardGroupId + "/anticipate",
            Map.of("transactionIds", List.of(p2, p2), "targetReferenceMonth", "2026-11"))
        .andExpect(status().isUnprocessableEntity());

    // Parcela de outro grupo -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cardGroupId + "/anticipate",
            Map.of("transactionIds", txIds(varGroup, 0), "targetReferenceMonth", "2026-10"))
        .andExpect(status().isUnprocessableEntity());

    // Destino igual ou posterior no cartão -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cardGroupId + "/anticipate",
            Map.of("transactionIds", List.of(p2), "targetReferenceMonth", "2026-12"))
        .andExpect(status().isUnprocessableEntity());

    // Cartão sem targetReferenceMonth ou com targetDueDate -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cardGroupId + "/anticipate",
            Map.of("transactionIds", List.of(p2), "targetDueDate", "2026-11-17"))
        .andExpect(status().isUnprocessableEntity());

    // Crediário sem targetDueDate ou com targetReferenceMonth -> 422
    JsonNode storeGroup =
        createInstallments(ana, storeCredit, "200.00", 2, "2026-11-01", "2026-11-10");
    long storeGroupId = storeGroup.get("id").asLong();
    long sp2 = storeGroup.get("transactions").get(1).get("id").asLong();

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + storeGroupId + "/anticipate",
            Map.of("transactionIds", List.of(sp2), "targetReferenceMonth", "2026-11"))
        .andExpect(status().isUnprocessableEntity());

    // Crediário com destino igual ao vencimento -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + storeGroupId + "/anticipate",
            Map.of("transactionIds", List.of(sp2), "targetDueDate", "2026-12-10"))
        .andExpect(status().isUnprocessableEntity());

    // Desconto negativo -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cardGroupId + "/anticipate",
            Map.of(
                "transactionIds", List.of(p2),
                "targetReferenceMonth", "2026-11",
                "discountAmount", "-1.00"))
        .andExpect(status().isUnprocessableEntity());

    // Desconto excessivo (parcela 100.00, desconto 100.00) -> 422
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + cardGroupId + "/anticipate",
            Map.of(
                "transactionIds", List.of(p2),
                "targetReferenceMonth", "2026-11",
                "discountAmount", "100.00"))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  void isolamentoEntreUsuariosRetorna404() throws Exception {
    JsonNode group = createInstallments(ana, card, "200.00", 2, "2026-11-05", null);
    long groupId = group.get("id").asLong();

    api.call(
            bruno,
            HttpMethod.POST,
            "/transaction-groups/" + groupId + "/anticipate",
            Map.of("transactionIds", txIds(group, 1), "targetReferenceMonth", "2026-11"))
        .andExpect(status().isNotFound());
  }

  @Test
  void refleteImediatamenteEmFaturaLimiteProjecaoDashboardEFluxoDeCaixa() throws Exception {
    // 3 parcelas de 100.00 em 2026-11, 2026-12, 2027-01
    JsonNode group = createInstallments(ana, card, "300.00", 3, "2026-11-05", null);
    long groupId = group.get("id").asLong();

    // Antecipa 2026-12 e 2027-01 para 2026-11 com desconto de 20.00 (total líquido 280.00)
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + groupId + "/anticipate",
            Map.of(
                "transactionIds", txIds(group, 1, 2),
                "targetReferenceMonth", "2026-11",
                "discountAmount", "20.00"))
        .andExpect(status().isOk());

    // Fatura 2026-11 tem 280.00 e limite usado caiu de 300.00 para 280.00 (disponível 4720.00)
    JsonNode invNov = api.get(ana, "/accounts/" + card + "/invoices/2026-11");
    assertThat(invNov.get("total").asText()).isEqualTo("280.00");
    assertThat(invNov.get("usedLimit").asText()).isEqualTo("280.00");
    assertThat(invNov.get("availableLimit").asText()).isEqualTo("4720.00");

    // Projeção de faturas: 2026-11 = 280.00, 2026-12 = 0.00, 2027-01 = 0.00
    JsonNode proj = api.get(ana, "/invoices/projection?from=2026-11&months=3&accountId=" + card);
    JsonNode cardProj = proj.get("cards").get(0).get("invoices");
    assertThat(cardProj.get(0).get("total").asText()).isEqualTo("280.00");
    assertThat(cardProj.get(1).get("total").asText()).isEqualTo("0.00");
    assertThat(cardProj.get(2).get("total").asText()).isEqualTo("0.00");

    // Dashboard 2026-11 reflete despesa de 280.00
    JsonNode dash = api.get(ana, "/dashboard?month=2026-11");
    assertThat(dash.get("totalMonth").asText()).isEqualTo("280.00");

    // Fluxo de caixa 2026-11 reflete saída de 280.00 e 2026-12 zerado
    JsonNode cashflow = api.get(ana, "/cashflow?from=2026-11&months=2");
    assertThat(cashflow.get(0).get("expectedExpense").asText()).isEqualTo("280.00");
    assertThat(cashflow.get(1).get("expectedExpense").asText()).isEqualTo("0.00");
  }

  @Test
  void idempotenciaReenvioComMesmaChaveRetornaReplaySemReaplicarDesconto() throws Exception {
    JsonNode group = createInstallments(ana, card, "300.00", 3, "2026-11-05", null);
    long groupId = group.get("id").asLong();
    String key = UUID.randomUUID().toString();
    String payload =
        objectMapper.writeValueAsString(
            Map.of(
                "transactionIds", txIds(group, 1, 2),
                "targetReferenceMonth", "2026-11",
                "discountAmount", "20.00"));

    mockMvc
        .perform(
            post("/transaction-groups/" + groupId + "/anticipate")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload))
        .andExpect(status().isOk())
        .andExpect(header().doesNotExist("Idempotent-Replayed"))
        .andExpect(jsonPath("$.totalAmount").value("280.00"));

    mockMvc
        .perform(
            post("/transaction-groups/" + groupId + "/anticipate")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload))
        .andExpect(status().isOk())
        .andExpect(header().string("Idempotent-Replayed", "true"))
        .andExpect(jsonPath("$.totalAmount").value("280.00"));
  }
}
