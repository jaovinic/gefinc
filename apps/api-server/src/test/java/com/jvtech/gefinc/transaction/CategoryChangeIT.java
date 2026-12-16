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
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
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

  // ---- apoio ----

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
