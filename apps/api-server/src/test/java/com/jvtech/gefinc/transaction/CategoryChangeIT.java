package com.jvtech.gefinc.transaction;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

/** Troca de categoria de lançamentos. Relógio: 2026-11-10; horizonte dos fixos: 2027-10. */
class CategoryChangeIT extends IntegrationTestBase {

  @Autowired private FixedRecurrenceJob job;

  private TestApi api;
  private TestUser ana;
  private long checking;
  private long food;
  private long leisure;
  private long salary;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    checking = api.checking(ana, "Itaú");
    food = api.category(ana, "Alimentação");
    leisure = api.category(ana, "Lazer");
    salary = api.category(ana, "Salário");
  }

  @Test
  void soEstaAlteraApenasAOcorrenciaMesmoPaga() throws Exception {
    long group = fixed("MONTHLY", food);
    long second = txId(group, 2);
    pay(second);

    patch(second, Map.of("categoryId", leisure, "version", versionOf(second)))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.categoryId").value(leisure))
        .andExpect(jsonPath("$.status").value("PAID"))
        .andExpect(jsonPath("$.version").value(versionOf(second)));

    assertThat(categoriesOf(group).subList(0, 3)).containsExactly(food, leisure, food);
    assertThat(groupCategory(group)).isEqualTo(food);
  }

  @Test
  void estaEAsProximasEmFixoMensalPreservaPagasEAnteriores() throws Exception {
    long group = fixed("MONTHLY", food);
    pay(txId(group, 4));

    change(group, Map.of("fromMonth", "2027-01", "fromInstallmentNumber", 3, "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.categoryId").value(leisure))
        .andExpect(jsonPath("$.totalAmount").value("50.00"));

    List<Long> categories = categoriesOf(group);
    assertThat(categories.subList(0, 5)).containsExactly(food, food, leisure, food, leisure);
    assertThat(categories.subList(4, 12)).containsOnly(leisure);
    assertThat(groupCategory(group)).isEqualTo(leisure);
  }

  @Test
  void estaEAsProximasEmFixoSemanalPreservaPagasEAnteriores() throws Exception {
    long group = fixed("WEEKLY", food);
    pay(txId(group, 4));

    change(group, Map.of("fromMonth", "2026-11", "fromInstallmentNumber", 3, "categoryId", leisure))
        .andExpect(status().isOk());

    List<Long> categories = categoriesOf(group);
    assertThat(categories.subList(0, 5)).containsExactly(food, food, leisure, food, leisure);
    assertThat(categories.subList(4, categories.size())).containsOnly(leisure);
    assertThat(groupCategory(group)).isEqualTo(leisure);
  }

  @Test
  void rotinaUsaACategoriaNovaDepoisDoLote() throws Exception {
    long group = fixed("MONTHLY", food);
    change(group, Map.of("fromMonth", "2026-11", "categoryId", leisure)).andExpect(status().isOk());

    clock.advance(Duration.ofDays(61));
    assertThat(job.topUp()).isEqualTo(2);

    assertThat(categoriesOf(group)).hasSize(14).containsOnly(leisure);
  }

  @Test
  void rotinaMantemACategoriaAntigaDepoisDeSoEsta() throws Exception {
    long group = fixed("MONTHLY", food);
    long last = txId(group, 12);
    patch(last, Map.of("categoryId", leisure, "version", 0)).andExpect(status().isOk());

    clock.advance(Duration.ofDays(61));
    assertThat(job.topUp()).isEqualTo(2);

    assertThat(categoriesOf(group).subList(12, 14)).containsOnly(food);
  }

  @Test
  void semPendentesDaliEmDianteOGrupoMudaMesmoAssim() throws Exception {
    long group = fixed("MONTHLY", food);
    pay(txId(group, 12));

    change(
            group,
            Map.of("fromMonth", "2027-10", "fromInstallmentNumber", 12, "categoryId", leisure))
        .andExpect(status().isOk());

    assertThat(categoriesOf(group)).containsOnly(food);
    assertThat(groupCategory(group)).isEqualTo(leisure);
  }

  @Test
  void parceladoEstaEAsProximasPreservaPagasEAnteriores() throws Exception {
    long group = installments(4, food);
    pay(txId(group, 3));

    change(group, Map.of("fromMonth", "2026-12", "fromInstallmentNumber", 2, "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.totalAmount").value("400.00"));

    assertThat(categoriesOf(group)).containsExactly(food, leisure, food, leisure);
    // Ainda há parcelas na categoria do grupo: ele não muda.
    assertThat(groupCategory(group)).isEqualTo(food);
  }

  @Test
  void parceladoSoEstaParcelaPagaNaoTocaNasDemais() throws Exception {
    long group = installments(3, food);
    long first = txId(group, 1);
    pay(first);

    patch(first, Map.of("categoryId", leisure, "version", versionOf(first)))
        .andExpect(status().isOk());

    assertThat(categoriesOf(group)).containsExactly(leisure, food, food);
    assertThat(groupCategory(group)).isEqualTo(food);
  }

  @Test
  void parceladoSemOcorrenciaNaCategoriaAntigaLiberaAExclusaoDela() throws Exception {
    long custom = newCategory("Pets");
    long group = installments(2, custom);

    patch(txId(group, 1), Map.of("categoryId", leisure, "version", 0)).andExpect(status().isOk());
    assertThat(groupCategory(group)).isEqualTo(custom);
    patch(txId(group, 2), Map.of("categoryId", leisure, "version", 0)).andExpect(status().isOk());

    assertThat(groupCategory(group)).isEqualTo(leisure);
    delete(custom).andExpect(status().isNoContent());
  }

  @Test
  void parceladoEmLoteSobreTodasSincronizaOGrupo() throws Exception {
    long custom = newCategory("Pets");
    long group = installments(3, custom);

    change(group, Map.of("fromMonth", "2026-11", "fromInstallmentNumber", 1, "categoryId", leisure))
        .andExpect(status().isOk());

    assertThat(groupCategory(group)).isEqualTo(leisure);
    delete(custom).andExpect(status().isNoContent());
  }

  @Test
  void avulsoMudaOcorrenciaEGrupo() throws Exception {
    long custom = newCategory("Pets");
    long group = variable(custom);
    long only = txId(group, 1);
    pay(only);

    patch(only, Map.of("categoryId", leisure, "version", versionOf(only)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.categoryId").value(leisure));

    assertThat(groupCategory(group)).isEqualTo(leisure);
    delete(custom).andExpect(status().isNoContent());
  }

  @Test
  void naoTrocaEntreReceitaEDespesa() throws Exception {
    long group = fixed("MONTHLY", food);

    patch(txId(group, 1), Map.of("categoryId", salary, "version", 0))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[?(@.field=='categoryId')]").exists());
    change(group, Map.of("fromMonth", "2026-11", "categoryId", salary))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[?(@.field=='categoryId')]").exists());

    assertThat(categoriesOf(group)).containsOnly(food);
  }

  @Test
  void categoriaInexistenteResponde404() throws Exception {
    long group = fixed("MONTHLY", food);

    patch(txId(group, 1), Map.of("categoryId", 999999, "version", 0))
        .andExpect(status().isNotFound());
    change(group, Map.of("fromMonth", "2026-11", "categoryId", 999999))
        .andExpect(status().isNotFound());
  }

  @Test
  void avulsoNaoAceitaAlteracaoEmLoteEValorSoValeNoFixo() throws Exception {
    long single = variable(food);
    change(single, Map.of("fromMonth", "2026-11", "categoryId", leisure))
        .andExpect(status().isUnprocessableEntity());

    long purchase = installments(2, food);
    change(purchase, Map.of("fromMonth", "2026-11", "amount", "10.00", "categoryId", leisure))
        .andExpect(status().isUnprocessableEntity());
    assertThat(categoriesOf(purchase)).containsOnly(food);
  }

  @Test
  void loteSemValorNemCategoriaResponde422() throws Exception {
    long group = fixed("MONTHLY", food);

    change(group, Map.of("fromMonth", "2026-11")).andExpect(status().isUnprocessableEntity());
  }

  @Test
  void valorECategoriaSaoAtomicosQuandoAFaturaFicariaNegativa() throws Exception {
    long card = api.card(ana, "Nubank", 10, 17);
    Map<String, Object> body = api.fixedBody("Streaming", "50.00", card, food, "2026-11-05", null);
    long group = api.createGroup(ana, body).get("id").asLong();
    String month =
        jdbc.queryForObject(
            "SELECT to_char(reference_month, 'YYYY-MM') FROM transactions"
                + " WHERE group_id = ? AND installment_number = 1",
            String.class,
            group);
    api.payInvoice(ana, card, month, "40.00", "2026-11-10").andExpect(status().isCreated());

    change(group, Map.of("fromMonth", month, "amount", "1.00", "categoryId", leisure))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("INVOICE_BALANCE_VIOLATION"));

    assertThat(categoriesOf(group)).containsOnly(food);
    assertThat(groupCategory(group)).isEqualTo(food);
    assertThat(
            jdbc.queryForObject(
                "SELECT total_amount::text FROM transaction_groups WHERE id = ?",
                String.class,
                group))
        .isEqualTo("50.00");

    // Só a categoria não mexe no saldo da fatura.
    change(group, Map.of("fromMonth", month, "categoryId", leisure)).andExpect(status().isOk());
    assertThat(categoriesOf(group)).containsOnly(leisure);
  }

  @Test
  void valorECategoriaJuntosNoFixo() throws Exception {
    long group = fixed("MONTHLY", food);

    change(group, Map.of("fromMonth", "2026-11", "amount", "70.00", "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.totalAmount").value("70.00"))
        .andExpect(jsonPath("$.transactions[0].amount").value("70.00"))
        .andExpect(jsonPath("$.transactions[0].categoryId").value(leisure))
        .andExpect(jsonPath("$.transactions[0].version").value(1));
  }

  @Test
  void versaoAntigaNaoAlteraACategoria() throws Exception {
    long group = fixed("MONTHLY", food);
    long first = txId(group, 1);
    change(group, Map.of("fromMonth", "2026-11", "categoryId", leisure)).andExpect(status().isOk());

    patch(first, Map.of("categoryId", food, "version", 0))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STALE_VERSION"));
    assertThat(categoriesOf(group)).containsOnly(leisure);
  }

  @Test
  void orcamentoEDashboardRefletemATroca() throws Exception {
    long group = variable(food);
    api.call(ana, HttpMethod.PUT, "/budgets/" + leisure, Map.of("limitAmount", "500.00"))
        .andExpect(status().isOk());

    patch(txId(group, 1), Map.of("categoryId", leisure, "version", 0)).andExpect(status().isOk());

    JsonNode budgets = api.get(ana, "/budgets?month=2026-11");
    assertThat(budgets.get("items"))
        .anySatisfy(
            item -> {
              assertThat(item.get("categoryId").asLong()).isEqualTo(leisure);
              assertThat(item.get("spentAmount").asText()).isEqualTo("80.00");
            });
    JsonNode byCategory = api.get(ana, "/dashboard?month=2026-11").get("byCategory");
    assertThat(byCategory).hasSize(1);
    assertThat(byCategory.get(0).get("categoryId").asLong()).isEqualTo(leisure);
  }

  // ---- lançamentos divididos entre categorias ----

  @Test
  void loteEmParceladoMistoPreservaADivisaoEContaAsQueFicaramDeFora() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(4, food);
    divide(txId(group, 3), food, "60.00", health, "40.00");
    List<String> slices = splitsOf(txId(group, 3));

    change(group, Map.of("fromMonth", "2026-11", "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.skippedSplitCount").value(1))
        .andExpect(jsonPath("$.categoryId").value(food));

    assertThat(categoriesOf(group)).containsExactly(leisure, leisure, food, leisure);
    assertThat(splitsOf(txId(group, 3))).isEqualTo(slices);
    assertPrincipalCategory(group);

    JsonNode listed = api.get(ana, "/transactions?categoryId=" + leisure);
    assertThat(listed.get("content"))
        .extracting(item -> item.get("id").asLong())
        .containsExactlyInAnyOrder(txId(group, 1), txId(group, 2), txId(group, 4));
    JsonNode byCategory = api.get(ana, "/dashboard?month=2027-01").get("byCategory");
    assertThat(byCategory)
        .extracting(item -> item.get("categoryId").asLong())
        .containsExactlyInAnyOrder(food, health);
  }

  @Test
  void loteSobreTodasDivididasNaoMudaNadaEMantemACategoriaDoGrupo() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(2, food);
    divide(txId(group, 1), food, "120.00", health, "80.00");
    divide(txId(group, 2), food, "120.00", health, "80.00");

    change(group, Map.of("fromMonth", "2026-11", "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.skippedSplitCount").value(2));

    assertThat(categoriesOf(group)).containsOnly(food);
    assertThat(groupCategory(group)).isEqualTo(food);
    assertPrincipalCategory(group);
  }

  @Test
  void loteNaoLevaOGrupoParaUmaCategoriaQueNenhumaParcelaTem() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(2, food);
    divide(txId(group, 1), health, "120.00", food, "80.00");
    divide(txId(group, 2), health, "120.00", food, "80.00");
    // Grupo numa categoria que nenhuma parcela tem como principal.
    jdbc.update("UPDATE transaction_groups SET category_id = ? WHERE id = ?", food, group);

    change(group, Map.of("fromMonth", "2026-11", "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.skippedSplitCount").value(2));

    assertThat(groupCategory(group)).isEqualTo(food);
  }

  @Test
  void divididaPagaOuJaNaCategoriaPedidaNaoEntraNaContagem() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(4, food);
    divide(txId(group, 1), food, "60.00", health, "40.00");
    pay(txId(group, 1));
    divide(txId(group, 2), leisure, "60.00", health, "40.00");
    divide(txId(group, 3), food, "60.00", health, "40.00");

    change(group, Map.of("fromMonth", "2026-11", "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.skippedSplitCount").value(1));

    assertThat(categoriesOf(group)).containsExactly(food, leisure, food, leisure);
    assertPrincipalCategory(group);
  }

  @Test
  void semDivididasAContagemNaoVemNaResposta() throws Exception {
    long group = installments(3, food);

    change(group, Map.of("fromMonth", "2026-11", "categoryId", leisure))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.skippedSplitCount").doesNotExist());
    put(group, "Sofá", food)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.skippedSplitCount").doesNotExist());

    assertThat(categoriesOf(group)).containsOnly(food);
    assertThat(groupCategory(group)).isEqualTo(food);
  }

  @Test
  void edicaoDoGrupoPreservaADivididaEAPagaEContaAsQueFicaramDeFora() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(4, food);
    pay(txId(group, 1));
    divide(txId(group, 2), food, "60.00", health, "40.00");
    List<String> slices = splitsOf(txId(group, 2));

    put(group, "Sofá novo", leisure)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.skippedSplitCount").value(1))
        .andExpect(jsonPath("$.categoryId").value(leisure));

    assertThat(categoriesOf(group)).containsExactly(food, food, leisure, leisure);
    assertThat(splitsOf(txId(group, 2))).isEqualTo(slices);
    assertPrincipalCategory(group);
  }

  @Test
  void edicaoDoGrupoSoNaDescricaoNaoMudaACategoriaDeDividida() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(2, food);
    divide(txId(group, 2), health, "120.00", food, "80.00");

    put(group, "Sofá novo", food)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.skippedSplitCount").value(1))
        .andExpect(jsonPath("$.description").value("Sofá novo"));

    assertThat(categoriesOf(group)).containsExactly(food, health);
    assertPrincipalCategory(group);
  }

  @Test
  void edicaoDoGrupoComTodasAsPendentesDivididasMantemACategoriaDele() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(2, food);
    divide(txId(group, 1), food, "120.00", health, "80.00");
    divide(txId(group, 2), food, "120.00", health, "80.00");

    put(group, "Sofá novo", leisure)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.skippedSplitCount").value(2))
        .andExpect(jsonPath("$.categoryId").value(food))
        .andExpect(jsonPath("$.description").value("Sofá novo"));

    assertThat(categoriesOf(group)).containsOnly(food);
    assertPrincipalCategory(group);
  }

  @Test
  void edicaoDoGrupoSoIncrementaAVersaoDasOcorrenciasQueMudamDeCategoria() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(4, food);
    pay(txId(group, 1));
    divide(txId(group, 2), food, "60.00", health, "40.00");
    patch(txId(group, 3), Map.of("categoryId", leisure, "version", 0)).andExpect(status().isOk());
    List<Long> before = versionsOf(group);

    put(group, "Sofá novo", leisure)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.reassignedTransactionIds.length()").value(1))
        .andExpect(jsonPath("$.reassignedTransactionIds[0]").value((int) txId(group, 4)));

    // Só a pendente que trocou de categoria: a paga, a dividida e a que já estava nela não mudam.
    assertThat(versionsOf(group))
        .containsExactly(before.get(0), before.get(1), before.get(2), before.get(3) + 1);

    List<Long> after = versionsOf(group);
    put(group, "Só a descrição", leisure)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.reassignedTransactionIds").isEmpty());
    assertThat(versionsOf(group)).isEqualTo(after);
  }

  @Test
  void patchSoComCategoriaEmDivididaResponde422SemGravarNada() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(2, food);
    long first = txId(group, 1);
    divide(first, food, "120.00", health, "80.00");
    long version = versionOf(first);
    List<String> slices = splitsOf(first);

    patch(first, Map.of("categoryId", leisure, "description", "Outra", "version", version))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract())
        .andExpect(
            jsonPath("$.errors[?(@.field=='categoryId')].message")
                .value(
                    "Este lançamento está dividido entre categorias; ajuste ou remova a divisão."));

    assertThat(categoriesOf(group)).containsOnly(food);
    assertThat(versionOf(first)).isEqualTo(version);
    assertThat(splitsOf(first)).isEqualTo(slices);
    assertThat(
            jdbc.queryForObject(
                "SELECT description FROM transaction_groups WHERE id = ?", String.class, group))
        .isEqualTo("Sofá");

    // A categoria atual repetida não é troca.
    patch(first, Map.of("categoryId", food, "version", version)).andExpect(status().isOk());
    // Remover a divisão escolhendo a categoria continua valendo.
    patch(first, Map.of("splits", List.of(), "categoryId", leisure, "version", versionOf(first)))
        .andExpect(status().isOk());
    assertThat(categoriesOf(group)).containsExactly(leisure, food);
    assertThat(splitsOf(first)).isEmpty();
  }

  @Test
  void outroUsuarioNaoEditaNemAlteraEmLoteOGrupoDividido() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(2, food);
    divide(txId(group, 1), food, "120.00", health, "80.00");
    TestUser bob = new TestUsers(mockMvc, objectMapper).registerAndLogin("bob@example.com");
    long bobCategory = api.category(bob, "Lazer");

    api.call(
            bob,
            HttpMethod.PUT,
            "/transaction-groups/" + group,
            Map.of("description", "Meu", "categoryId", bobCategory, "version", 0))
        .andExpect(status().isNotFound());
    api.call(
            bob,
            HttpMethod.POST,
            "/transaction-groups/" + group + "/amount-changes",
            Map.of("fromMonth", "2026-11", "categoryId", bobCategory))
        .andExpect(status().isNotFound());

    assertThat(categoriesOf(group)).containsOnly(food);
    assertThat(groupCategory(group)).isEqualTo(food);
  }

  @Test
  void repeticaoComAMesmaChaveDevolveAMesmaContagem() throws Exception {
    long health = newCategory("Farmácia");
    long group = installments(2, food);
    divide(txId(group, 2), food, "120.00", health, "80.00");
    String key = UUID.randomUUID().toString();
    String body =
        objectMapper.writeValueAsString(Map.of("fromMonth", "2026-11", "categoryId", leisure));

    for (int attempt = 0; attempt < 2; attempt++) {
      mockMvc
          .perform(
              post("/transaction-groups/" + group + "/amount-changes")
                  .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                  .header("Idempotency-Key", key)
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(body))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.skippedSplitCount").value(1));
    }

    assertThat(categoriesOf(group)).containsExactly(leisure, food);
  }

  // ---- apoio ----

  private ResultActions put(long group, String description, long category) throws Exception {
    long version =
        jdbc.queryForObject(
            "SELECT version FROM transaction_groups WHERE id = ?", Long.class, group);
    return api.call(
        ana,
        HttpMethod.PUT,
        "/transaction-groups/" + group,
        Map.of("description", description, "categoryId", category, "version", version));
  }

  private void divide(long id, long first, String firstAmount, long second, String secondAmount)
      throws Exception {
    patch(
            id,
            Map.of(
                "splits",
                List.of(
                    Map.of("categoryId", first, "amount", firstAmount),
                    Map.of("categoryId", second, "amount", secondAmount)),
                "version",
                versionOf(id)))
        .andExpect(status().isOk());
  }

  private List<String> splitsOf(long id) {
    return jdbc.queryForList(
        "SELECT category_id || ':' || amount FROM transaction_splits WHERE transaction_id = ?"
            + " ORDER BY position",
        String.class,
        id);
  }

  /** Em lançamento dividido, a categoria é a da fatia de maior valor (no empate, a primeira). */
  private void assertPrincipalCategory(long group) {
    assertThat(
            jdbc.queryForList(
                "SELECT t.id FROM transactions t WHERE t.group_id = ? AND t.category_id <>"
                    + " (SELECT s.category_id FROM transaction_splits s"
                    + " WHERE s.transaction_id = t.id AND s.user_id = t.user_id"
                    + " ORDER BY s.amount DESC, s.position, s.id LIMIT 1)",
                Long.class,
                group))
        .isEmpty();
  }

  private long fixed(String frequency, long category) throws Exception {
    Map<String, Object> body =
        api.fixedBody("Internet", "50.00", checking, category, "2026-11-05", "2026-11-05");
    body.put("recurrenceFrequency", frequency);
    return api.createGroup(ana, body).get("id").asLong();
  }

  private long installments(int count, long category) throws Exception {
    Map<String, Object> body =
        api.groupBody(
            "INSTALLMENT", "Sofá", "400.00", checking, category, "2026-11-05", "2026-11-05");
    body.put("totalInstallments", count);
    return api.createGroup(ana, body).get("id").asLong();
  }

  private long variable(long category) throws Exception {
    return api.createGroup(
            ana, api.variableBody("Ração", "80.00", checking, category, "2026-11-08", "2026-11-12"))
        .get("id")
        .asLong();
  }

  private long newCategory(String name) throws Exception {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("name", name);
    body.put("type", "EXPENSE");
    body.put("colorHex", "#112233");
    return api.json(
            api.call(ana, HttpMethod.POST, "/categories", body).andExpect(status().isCreated()))
        .get("id")
        .asLong();
  }

  private ResultActions delete(long category) throws Exception {
    return api.call(ana, HttpMethod.DELETE, "/categories/" + category, null);
  }

  private ResultActions patch(long id, Map<String, Object> body) throws Exception {
    return api.call(ana, HttpMethod.PATCH, "/transactions/" + id, body);
  }

  private ResultActions change(long group, Map<String, Object> body) throws Exception {
    return api.call(ana, HttpMethod.POST, "/transaction-groups/" + group + "/amount-changes", body);
  }

  private void pay(long id) throws Exception {
    api.call(
            ana,
            HttpMethod.POST,
            "/transactions/" + id + "/pay",
            Map.of("paymentDate", "2026-11-10"))
        .andExpect(status().isOk());
  }

  private long txId(long group, int number) {
    return jdbc.queryForObject(
        "SELECT id FROM transactions WHERE group_id = ? AND installment_number = ?",
        Long.class,
        group,
        number);
  }

  private long versionOf(long id) {
    return jdbc.queryForObject("SELECT version FROM transactions WHERE id = ?", Long.class, id);
  }

  private List<Long> versionsOf(long group) {
    return jdbc.queryForList(
        "SELECT version FROM transactions WHERE group_id = ? ORDER BY installment_number",
        Long.class,
        group);
  }

  private List<Long> categoriesOf(long group) {
    return new ArrayList<>(
        jdbc.queryForList(
            "SELECT category_id FROM transactions WHERE group_id = ? ORDER BY installment_number",
            Long.class,
            group));
  }

  private long groupCategory(long group) {
    return jdbc.queryForObject(
        "SELECT category_id FROM transaction_groups WHERE id = ?", Long.class, group);
  }
}
