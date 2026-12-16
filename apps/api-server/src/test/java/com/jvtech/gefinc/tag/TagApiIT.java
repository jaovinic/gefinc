package com.jvtech.gefinc.tag;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

class TagApiIT extends IntegrationTestBase {

  private TestUsers testUsers;
  private TestApi api;
  private TestUser user;
  private long accountId;
  private long expenseCategoryId;
  private long incomeCategoryId;

  @BeforeEach
  void setUp() throws Exception {
    testUsers = new TestUsers(mockMvc, objectMapper);
    api = new TestApi(mockMvc, objectMapper);
    user = testUsers.registerAndLogin("tags-user@teste.com");
    accountId = api.checking(user, "Conta Principal");
    expenseCategoryId = api.category(user, "Alimentação");
    incomeCategoryId = api.category(user, "Salário");
  }

  private long createTag(TestUser owner, String name, String colorHex) throws Exception {
    return api.json(
            api.call(owner, HttpMethod.POST, "/tags", Map.of("name", name, "colorHex", colorHex))
                .andExpect(status().isCreated()))
        .get("id")
        .asLong();
  }

  @Test
  void crudDeTagsComUnicidadeCaseInsensitiveEExclusaoDesassociaLancamentos() throws Exception {
    long viagemId = createTag(user, "Viagem", "#3B82F6");
    createTag(user, "Carro", "#10B981");

    // Nome duplicado ignorando caixa -> 409 TAG_NAME_TAKEN
    api.call(user, HttpMethod.POST, "/tags", Map.of("name", "  viagem  ", "colorHex", "#EF4444"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("TAG_NAME_TAKEN"));

    // Listagem ordenada alfabeticamente
    JsonNode listed = api.get(user, "/tags");
    assertThat(listed).hasSize(2);
    assertThat(listed.get(0).get("name").asText()).isEqualTo("Carro");
    assertThat(listed.get(1).get("name").asText()).isEqualTo("Viagem");

    // PATCH renomeia e altera cor
    api.call(
            user,
            HttpMethod.PATCH,
            "/tags/" + viagemId,
            Map.of("name", "Viagem Férias", "colorHex", "#8B5CF6"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.name").value("Viagem Férias"))
        .andExpect(jsonPath("$.colorHex").value("#8B5CF6"));

    // Associa em um lançamento
    Map<String, Object> body =
        api.variableBody(
            "Hotel", "350.00", accountId, expenseCategoryId, "2026-11-10", "2026-11-10");
    body.put("notes", "Diária com café incluso");
    body.put("tagIds", List.of(viagemId));
    JsonNode created = api.createGroup(user, body);
    long txId = created.get("transactions").get(0).get("id").asLong();
    assertThat(created.get("notes").asText()).isEqualTo("Diária com café incluso");
    assertThat(created.get("tags")).hasSize(1);
    assertThat(created.get("tags").get(0).get("name").asText()).isEqualTo("Viagem Férias");

    // Exclui tag -> 204 e lançamento fica sem a tag
    api.call(user, HttpMethod.DELETE, "/tags/" + viagemId, null).andExpect(status().isNoContent());

    JsonNode afterDelete = api.get(user, "/transactions/" + txId);
    assertThat(afterDelete.get("tags")).isEmpty();
    assertThat(afterDelete.get("notes").asText()).isEqualTo("Diária com café incluso");
  }

  @Test
  void patchEmLancamentoPagoAtualizaNotesETagsSemAlterarValores() throws Exception {
    long tag1 = createTag(user, "Reembolsável", "#F59E0B");
    long tag2 = createTag(user, "IRPF", "#06B6D4");

    Map<String, Object> body =
        api.variableBody(
            "Consulta médica", "220.00", accountId, expenseCategoryId, "2026-11-10", "2026-11-10");
    body.put("payNow", true);
    body.put("notes", "Recibo inicial");
    body.put("tagIds", List.of(tag1));
    JsonNode created = api.createGroup(user, body);
    JsonNode tx = created.get("transactions").get(0);
    long txId = tx.get("id").asLong();
    long version = tx.get("version").asLong();
    assertThat(tx.get("status").asText()).isEqualTo("PAID");

    // Atualiza apenas notes e tagIds em lançamento pago -> 200
    JsonNode patched =
        api.json(
            api.call(
                    user,
                    HttpMethod.PATCH,
                    "/transactions/" + txId,
                    Map.of(
                        "notes",
                        "Recibo enviado ao plano",
                        "tagIds",
                        List.of(tag1, tag2),
                        "version",
                        version))
                .andExpect(status().isOk()));
    assertThat(patched.get("notes").asText()).isEqualTo("Recibo enviado ao plano");
    assertThat(patched.get("tags")).hasSize(2);

    // Limpa notes com "" e remove todas as tags com []
    JsonNode cleared =
        api.json(
            api.call(
                    user,
                    HttpMethod.PATCH,
                    "/transactions/" + txId,
                    Map.of(
                        "notes",
                        "",
                        "tagIds",
                        List.of(),
                        "version",
                        patched.get("version").asLong()))
                .andExpect(status().isOk()));
    assertThat(cleared.has("notes")).isFalse();
    assertThat(cleared.get("tags")).isEmpty();
  }

  @Test
  void filtroPorTagsBuscaEmNotesEResumoConsolidadoSemDuplicacao() throws Exception {
    long tagViagem = createTag(user, "Viagem", "#3B82F6");
    long tagReembolso = createTag(user, "Reembolsável", "#10B981");

    // Lançamento com DUAS tags (não pode duplicar no consolidado)
    Map<String, Object> hotel =
        api.variableBody(
            "Hotel SP", "400.00", accountId, expenseCategoryId, "2026-11-10", "2026-11-10");
    hotel.put("notes", "Congresso anual");
    hotel.put("tagIds", List.of(tagViagem, tagReembolso));
    api.createGroup(user, hotel);

    // Receita com uma tag
    Map<String, Object> reembolso =
        api.variableBody(
            "Reembolso empresa", "250.00", accountId, incomeCategoryId, "2026-11-12", "2026-11-12");
    reembolso.put("tagIds", List.of(tagReembolso));
    api.createGroup(user, reembolso);

    // Lançamento sem tags
    api.createGroup(
        user,
        api.variableBody(
            "Mercado", "100.00", accountId, expenseCategoryId, "2026-11-11", "2026-11-11"));

    // Filtro por tagViagem retorna só o hotel
    JsonNode filtered = api.get(user, "/transactions?month=2026-11&tagIds=" + tagViagem);
    assertThat(filtered.get("totalElements").asLong()).isEqualTo(1);
    assertThat(filtered.get("content").get(0).get("description").asText()).isEqualTo("Hotel SP");

    // Busca textual q encontra também em notes
    JsonNode byNotes = api.get(user, "/transactions?month=2026-11&q=congresso");
    assertThat(byNotes.get("totalElements").asLong()).isEqualTo(1);
    assertThat(byNotes.get("content").get(0).get("description").asText()).isEqualTo("Hotel SP");

    // Resumo consolidado para ambas as tags: hotel conta UMA única vez no consolidado!
    JsonNode summary =
        api.get(
            user, "/tags/summary?month=2026-11&tagIds=" + tagViagem + "&tagIds=" + tagReembolso);
    assertThat(summary.get("incomeTotal").asText()).isEqualTo("250.00");
    assertThat(summary.get("expenseTotal").asText()).isEqualTo("400.00");
    assertThat(summary.get("balance").asText()).isEqualTo("-150.00");
    assertThat(summary.get("transactionCount").asLong()).isEqualTo(2);
    assertThat(summary.get("items")).hasSize(2);
  }
}
