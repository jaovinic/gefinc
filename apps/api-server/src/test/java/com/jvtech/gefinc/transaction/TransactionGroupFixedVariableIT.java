package com.jvtech.gefinc.transaction;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/** Relógio dos testes: 2026-11-10 (hoje); horizonte dos lançamentos fixos: 2027-10. */
class TransactionGroupFixedVariableIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private long checking;
  private long card;
  private long mercado;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    checking = api.checking(ana, "Itaú");
    card = api.card(ana, "Nubank", 10, 17);
    mercado = api.category(ana, "Alimentação");
  }

  private List<String> dueDates(JsonNode group) {
    List<String> dates = new ArrayList<>();
    group.get("transactions").forEach(t -> dates.add(t.get("dueDate").asText()));
    return dates;
  }

  @Test
  void avulsoForaDoCartaoGeraUmLancamentoNoVencimentoInformado() throws Exception {
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups",
            api.variableBody("Mercado", "150.00", checking, mercado, "2026-11-08", "2026-11-12"))
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.recurrenceType").value("VARIABLE"))
        .andExpect(jsonPath("$.totalAmount").value("150.00"))
        .andExpect(jsonPath("$.transactions.length()").value(1))
        .andExpect(jsonPath("$.transactions[0].dueDate").value("2026-11-12"))
        .andExpect(jsonPath("$.transactions[0].amount").value("150.00"))
        .andExpect(jsonPath("$.transactions[0].status").value("PENDING"))
        .andExpect(jsonPath("$.transactions[0].overdue").value(false))
        .andExpect(jsonPath("$.transactions[0].description").value("Mercado"));
  }

  @Test
  void avulsoForaDoCartaoExigeOVencimento() throws Exception {
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups",
            api.variableBody("Mercado", "150.00", checking, mercado, "2026-11-08", null))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[?(@.field=='firstDueDate')]").exists());
  }

  @Test
  void avulsoNoCartaoUsaOVencimentoDaFaturaEIgnoraOInformado() throws Exception {
    // compra dia 12, após o fechamento (dia 10): vence dia 17 do mês seguinte
    JsonNode group =
        api.createGroup(
            ana, api.variableBody("Livro", "80.00", card, mercado, "2026-11-12", "2026-11-20"));

    assertThat(dueDates(group)).containsExactly("2026-12-17");
  }

  @Test
  void fixoForaDoCartaoGeraDozeOcorrenciasMensais() throws Exception {
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, mercado, "2026-11-05", "2026-11-05"));

    assertThat(group.get("transactions")).hasSize(12);
    assertThat(dueDates(group).get(0)).isEqualTo("2026-11-05");
    assertThat(dueDates(group).get(11)).isEqualTo("2027-10-05");
    assertThat(group.get("transactions").get(0).get("installmentNumber").asInt()).isEqualTo(1);
    assertThat(group.get("transactions").get(11).get("installmentNumber").asInt()).isEqualTo(12);
    assertThat(group.get("transactions").findValuesAsText("amount")).containsOnly("99.90");
  }

  @Test
  void fixoNoDia31PreservaODiaOriginalUsandoOUltimoDiaDoMes() throws Exception {
    JsonNode group =
        api.createGroup(
            ana,
            api.fixedBody("Aluguel", "1000.00", checking, mercado, "2026-11-01", "2026-12-31"));

    assertThat(dueDates(group)).startsWith("2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31");
  }

  @Test
  void fixoNoCartaoVenceNoDiaDaFaturaDeCadaMes() throws Exception {
    // assinatura comprada dia 5 (antes do fechamento dia 10): vence dia 17 de cada mês
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Streaming", "39.90", card, mercado, "2026-11-05", "2026-11-05"));

    assertThat(group.get("transactions")).hasSize(12);
    assertThat(dueDates(group).get(0)).isEqualTo("2026-11-17");
    assertThat(dueDates(group).get(11)).isEqualTo("2027-10-17");
  }

  @Test
  void fixoNoCartaoComCompraAposOFechamentoComecaNoMesSeguinte() throws Exception {
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Streaming", "39.90", card, mercado, "2026-11-12", null));

    assertThat(dueDates(group).get(0)).isEqualTo("2026-12-17");
    assertThat(dueDates(group).get(group.get("transactions").size() - 1)).isEqualTo("2027-10-17");
  }

  @Test
  void alterarOValorValeSoDeUmMesEmDiante() throws Exception {
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, mercado, "2026-11-05", "2026-11-05"));
    long id = group.get("id").asLong();
    long paidMarch = group.get("transactions").get(4).get("id").asLong();
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + paidMarch + "/pay",
            Map.of("paymentDate", "2027-03-05"))
        .andExpect(status().isOk());

    JsonNode changed =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/transaction-groups/" + id + "/amount-changes",
                    Map.of("fromMonth", "2027-02", "amount", "120.00"))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    List<String> amounts = changed.get("transactions").findValuesAsText("amount");
    assertThat(amounts.subList(0, 3)).containsOnly("99.90"); // nov, dez, jan
    assertThat(amounts.get(3)).isEqualTo("120.00"); // fev
    assertThat(amounts.get(4)).isEqualTo("99.90"); // mar: já paga, preservada
    assertThat(amounts.subList(5, 12)).containsOnly("120.00");
    assertThat(changed.get("totalAmount").asText()).isEqualTo("120.00");
  }

  @Test
  void alterarOValorForaDaJanelaGeradaERecusado() throws Exception {
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, mercado, "2026-11-05", "2026-11-05"));

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + group.get("id").asLong() + "/amount-changes",
            Map.of("fromMonth", "2028-06", "amount", "120.00"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[?(@.field=='fromMonth')]").exists());
  }

  @Test
  void encerrarRemoveAsPendentesPosterioresEPreservaAsPagas() throws Exception {
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, mercado, "2026-11-05", "2026-11-05"));
    long id = group.get("id").asLong();
    long paidJune = group.get("transactions").get(7).get("id").asLong();
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + paidJune + "/pay",
            Map.of("paymentDate", "2027-06-05"))
        .andExpect(status().isOk());

    JsonNode ended =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/transaction-groups/" + id + "/end",
                    Map.of("endMonth", "2027-03"))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(ended.get("endMonth").asText()).isEqualTo("2027-03");
    List<String> dates = dueDates(ended);
    assertThat(dates).contains("2027-03-05", "2027-06-05"); // a paga posterior fica
    assertThat(dates).doesNotContain("2027-04-05", "2027-05-05", "2027-07-05");
  }

  @Test
  void soLancamentoFixoPodeSerEncerradoOuTerValorAlterado() throws Exception {
    JsonNode group =
        api.createGroup(
            ana,
            api.variableBody("Mercado", "10.00", checking, mercado, "2026-11-08", "2026-11-12"));
    long id = group.get("id").asLong();

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + id + "/end",
            Map.of("endMonth", "2026-12"))
        .andExpect(status().isUnprocessableEntity());
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + id + "/amount-changes",
            Map.of("fromMonth", "2026-11", "amount", "11.00"))
        .andExpect(status().isUnprocessableEntity());
  }

  @Test
  void editaDescricaoECategoriaDasOcorrenciasPendentes() throws Exception {
    long lazer = api.category(ana, "Lazer");
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, mercado, "2026-11-05", "2026-11-05"));
    long paidFirst = group.get("transactions").get(0).get("id").asLong();
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + paidFirst + "/pay",
            Map.of("paymentDate", "2026-11-05"))
        .andExpect(status().isOk());

    JsonNode updated =
        api.json(
            api.call(
                    ana,
                    HttpMethod.PUT,
                    "/transaction-groups/" + group.get("id").asLong(),
                    Map.of(
                        "description",
                        "Internet fibra",
                        "categoryId",
                        lazer,
                        "version",
                        group.get("version").asLong()))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(updated.get("description").asText()).isEqualTo("Internet fibra");
    assertThat(updated.get("categoryId").asLong()).isEqualTo(lazer);
    assertThat(updated.get("transactions").get(0).get("categoryId").asLong())
        .isEqualTo(mercado); // paga
    assertThat(updated.get("transactions").get(1).get("categoryId").asLong()).isEqualTo(lazer);
  }

  private Map<String, Object> recurring(String frequency, long accountId, String date) {
    Map<String, Object> body = api.fixedBody("Diarista", "100.00", accountId, mercado, date, date);
    body.put("recurrenceFrequency", frequency);
    return body;
  }

  private JsonNode changeAmount(long groupId, Map<String, Object> body) throws Exception {
    return api.json(
        api.call(ana, HttpMethod.POST, "/transaction-groups/" + groupId + "/amount-changes", body)
            .andExpect(status().isOk())
            .andExpect(matchesContract()));
  }

  private void pay(JsonNode group, int index, String date) throws Exception {
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + group.get("transactions").get(index).get("id").asLong() + "/pay",
            Map.of("paymentDate", date))
        .andExpect(status().isOk());
  }

  @Test
  void semanalGeraVariasOcorrenciasNoMesmoMesAteOHorizonte() throws Exception {
    JsonNode group =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/transaction-groups",
                    recurring("WEEKLY", checking, "2026-11-05"))
                .andExpect(status().isCreated())
                .andExpect(matchesContract())
                .andExpect(jsonPath("$.recurrenceFrequency").value("WEEKLY"))
                .andExpect(jsonPath("$.transactions[0].recurrenceFrequency").value("WEEKLY")));

    assertThat(dueDates(group))
        .hasSize(52)
        .startsWith("2026-11-05", "2026-11-12", "2026-11-19", "2026-11-26", "2026-12-03")
        .endsWith("2027-10-28");
    assertThat(group.get("transactions").get(51).get("installmentNumber").asInt()).isEqualTo(52);
  }

  @Test
  void cadaRepeticaoVaiAteOHorizonteComAoMenosUmaOcorrenciaFutura() throws Exception {
    assertThat(dueDates(api.createGroup(ana, recurring("BIWEEKLY", checking, "2026-11-05"))))
        .hasSize(26)
        .endsWith("2027-10-21");
    assertThat(dueDates(api.createGroup(ana, recurring("QUARTERLY", checking, "2026-11-30"))))
        .containsExactly("2026-11-30", "2027-02-28", "2027-05-30", "2027-08-30");
    assertThat(dueDates(api.createGroup(ana, recurring("SEMIANNUAL", checking, "2026-11-05"))))
        .containsExactly("2026-11-05", "2027-05-05");
    assertThat(dueDates(api.createGroup(ana, recurring("ANNUAL", checking, "2026-11-05"))))
        .containsExactly("2026-11-05", "2027-11-05");
    // Já no futuro: a primeira basta.
    assertThat(dueDates(api.createGroup(ana, recurring("ANNUAL", checking, "2027-03-05"))))
        .containsExactly("2027-03-05");
    assertThat(dueDates(api.createGroup(ana, recurring("ANNUAL", checking, "2025-01-15"))))
        .containsExactly("2025-01-15", "2026-01-15", "2027-01-15");
  }

  @Test
  void respostaSoTrazRepeticaoNoLancamentoFixo() throws Exception {
    JsonNode monthly =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, mercado, "2026-11-05", "2026-11-05"));
    assertThat(monthly.get("recurrenceFrequency").asText()).isEqualTo("MONTHLY");

    Map<String, Object> body =
        api.variableBody("Mercado", "10.00", checking, mercado, "2026-11-08", "2026-11-12");
    body.put("recurrenceFrequency", "MONTHLY");
    JsonNode single = api.createGroup(ana, body);
    assertThat(single.has("recurrenceFrequency")).isFalse();
    assertThat(single.get("transactions").get(0).has("recurrenceFrequency")).isFalse();
  }

  @Test
  void repeticaoDiferenteDeMensalSoValeParaFixo() throws Exception {
    for (String type : List.of("VARIABLE", "INSTALLMENT")) {
      Map<String, Object> body =
          api.groupBody(type, "x", "100.00", checking, mercado, "2026-11-08", "2026-11-12");
      if ("INSTALLMENT".equals(type)) {
        body.put("totalInstallments", 1);
      }
      body.put("recurrenceFrequency", "WEEKLY");
      api.call(ana, HttpMethod.POST, "/transaction-groups", body)
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[?(@.field=='recurrenceFrequency')]").exists());
    }
    api.call(
            ana, HttpMethod.POST, "/transaction-groups", recurring("DAILY", checking, "2026-11-05"))
        .andExpect(status().isBadRequest());
  }

  @Test
  void primeiraDataAntigaDemaisERecusadaSemGravarNada() throws Exception {
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups",
            recurring("WEEKLY", checking, "1990-01-01"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[?(@.field=='firstDueDate')]").exists());
    api.call(ana, HttpMethod.POST, "/transaction-groups", recurring("WEEKLY", card, "1990-01-01"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[?(@.field=='purchaseDate')]").exists());
    assertThat(jdbc.queryForObject("SELECT count(*) FROM transaction_groups", Integer.class))
        .isZero();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Integer.class)).isZero();
  }

  @Test
  void semanalNoCartaoRepeteOVencimentoDaFatura() throws Exception {
    JsonNode group = api.createGroup(ana, recurring("WEEKLY", card, "2026-11-12"));

    // Compras de 12/11 a 10/12 (dia do fechamento) caem na mesma fatura.
    assertThat(dueDates(group))
        .startsWith(
            "2026-12-17", "2026-12-17", "2026-12-17", "2026-12-17", "2026-12-17", "2027-01-17");
  }

  @Test
  void reajusteAPartirDeUmaOcorrenciaNaoMudaAsAnterioresDoMesmoMesNemAsPagas() throws Exception {
    JsonNode group = api.createGroup(ana, recurring("WEEKLY", checking, "2026-11-05"));
    long id = group.get("id").asLong();
    pay(group, 3, "2026-11-10");

    // fromInstallmentNumber prevalece sobre fromMonth, mesmo fora do que foi gerado.
    JsonNode changed =
        changeAmount(
            id, Map.of("fromMonth", "2030-01", "amount", "130.00", "fromInstallmentNumber", 3));

    List<String> amounts = changed.get("transactions").findValuesAsText("amount");
    assertThat(amounts.subList(0, 2)).containsOnly("100.00");
    assertThat(amounts.get(2)).isEqualTo("130.00");
    assertThat(amounts.get(3)).isEqualTo("100.00"); // paga
    assertThat(amounts.subList(4, 52)).containsOnly("130.00");
    assertThat(changed.get("totalAmount").asText()).isEqualTo("130.00");
  }

  @Test
  void reajusteRecusaOcorrenciaForaDoQueFoiGerado() throws Exception {
    long id = api.createGroup(ana, recurring("WEEKLY", checking, "2026-11-05")).get("id").asLong();

    for (int number : new int[] {0, 53}) {
      api.call(
              ana,
              HttpMethod.POST,
              "/transaction-groups/" + id + "/amount-changes",
              Map.of("fromMonth", "2026-11", "amount", "1.00", "fromInstallmentNumber", number))
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[?(@.field=='fromInstallmentNumber')]").exists());
    }
  }

  @Test
  void encerrarSemanalMantemAsOcorrenciasAteOFimDoMes() throws Exception {
    long id = api.createGroup(ana, recurring("WEEKLY", checking, "2026-11-05")).get("id").asLong();

    JsonNode ended =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/transaction-groups/" + id + "/end",
                    Map.of("endMonth", "2026-12"))
                .andExpect(status().isOk()));

    assertThat(dueDates(ended)).hasSize(9).endsWith("2026-12-31");
  }

  @Test
  void vencimentoDeUmaOcorrenciaSemanalPodeCairNoMesmoDiaDeOutra() throws Exception {
    JsonNode weekly = api.createGroup(ana, recurring("WEEKLY", checking, "2026-11-12"));
    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + weekly.get("transactions").get(0).get("id").asLong(),
            Map.of("dueDate", "2026-11-19", "version", 0))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.dueDate").value("2026-11-19"));
  }

  @Test
  void levarOcorrenciaMensalParaMesJaOcupadoResponde409() throws Exception {
    JsonNode fixed =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, mercado, "2026-11-05", "2026-11-05"));
    long first = fixed.get("transactions").get(0).get("id").asLong();

    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + first,
            Map.of("dueDate", "2026-12-20", "description", "Outro nome", "version", 0))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("CONFLICT"))
        .andExpect(
            jsonPath("$.detail")
                .value("Já existe uma ocorrência deste lançamento no mês escolhido."));

    JsonNode after = api.get(ana, "/transaction-groups/" + fixed.get("id").asLong());
    assertThat(after.get("description").asText()).isEqualTo("Internet");
    assertThat(dueDates(after).get(0)).isEqualTo("2026-11-05");
  }

  @Test
  void reajusteEmLancamentoSemOcorrenciasRespondeErroTratado() throws Exception {
    long id =
        api.createGroup(
                ana,
                api.fixedBody("Internet", "99.90", checking, mercado, "2026-12-05", "2026-12-05"))
            .get("id")
            .asLong();
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + id + "/end",
            Map.of("endMonth", "2026-11"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.transactions.length()").value(0));

    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + id + "/amount-changes",
            Map.of("fromMonth", "2026-12", "amount", "10.00"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + id + "/amount-changes",
            Map.of("fromMonth", "2026-12", "amount", "10.00", "fromInstallmentNumber", 1))
        .andExpect(status().isUnprocessableEntity());
  }
}
