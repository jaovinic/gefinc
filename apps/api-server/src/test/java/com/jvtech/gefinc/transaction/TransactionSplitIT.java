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
import com.jvtech.gefinc.transaction.TransactionDtos.SplitInput;
import com.jvtech.gefinc.transaction.TransactionDtos.SplitResponse;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

class TransactionSplitIT extends IntegrationTestBase {

  private TestApi api;
  private TestUser ana;
  private TestUser bruno;
  private long checking;
  private long card;
  private long food;
  private long cleaning;
  private long health;
  private long salary;
  private long bonus;
  private long brunoFood;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    bruno = users.registerAndLogin("bruno@example.com");
    checking = api.checking(ana, "Itaú");
    card = api.card(ana, "Nubank", 10, 17);
    food = api.category(ana, "Alimentação");
    cleaning = api.category(ana, "Compras");
    health = api.category(ana, "Saúde");
    salary = api.category(ana, "Salário");
    bonus =
        api.json(
                api.call(
                        ana,
                        HttpMethod.POST,
                        "/categories",
                        Map.of("name", "Bônus", "type", "INCOME", "colorHex", "#10B981"))
                    .andExpect(status().isCreated()))
            .get("id")
            .asLong();
    brunoFood = api.category(bruno, "Alimentação");
  }

  private static Map<String, Object> split(long categoryId, String amount, String note) {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("categoryId", categoryId);
    m.put("amount", amount);
    if (note != null) {
      m.put("note", note);
    }
    return m;
  }

  @Test
  void criaLancamentoAvulsoDivididoEFiltraPorCategoriaSecundaria() throws Exception {
    Map<String, Object> body =
        api.variableBody("Supermercado", "150.00", checking, food, "2026-11-10", "2026-11-10");
    body.put(
        "splits",
        List.of(
            split(food, "40.00", "Hortifruti"), split(cleaning, "110.00", "Produtos de limpeza")));

    JsonNode group =
        api.json(
            api.call(ana, HttpMethod.POST, "/transaction-groups", body)
                .andExpect(status().isCreated())
                .andExpect(matchesContract()));

    // Categoria principal derivada da maior fatia (Limpeza = 110.00)
    assertThat(group.get("categoryId").asLong()).isEqualTo(cleaning);
    JsonNode tx = group.get("transactions").get(0);
    assertThat(tx.get("categoryId").asLong()).isEqualTo(cleaning);
    assertThat(tx.get("splits").size()).isEqualTo(2);
    assertThat(tx.get("splits").get(0).get("categoryId").asLong()).isEqualTo(food);
    assertThat(tx.get("splits").get(0).get("amount").asText()).isEqualTo("40.00");
    assertThat(tx.get("splits").get(0).get("note").asText()).isEqualTo("Hortifruti");
    assertThat(tx.get("splits").get(1).get("categoryId").asLong()).isEqualTo(cleaning);
    assertThat(tx.get("splits").get(1).get("amount").asText()).isEqualTo("110.00");

    // Filtro por categoria secundária (Alimentação) encontra o lançamento
    JsonNode listFood =
        api.json(
            api.call(ana, HttpMethod.GET, "/transactions?categoryId=" + food, null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    assertThat(listFood.get("totalElements").asInt()).isEqualTo(1);
    assertThat(listFood.get("content").get(0).get("splits").size()).isEqualTo(2);

    // Categoria usada apenas em split secundário não pode ser excluída (409 CATEGORY_IN_USE)
    api.call(ana, HttpMethod.GET, "/categories/" + food + "/usage", null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.canDelete").value(false))
        .andExpect(jsonPath("$.transactionCount").value(1));

    api.call(ana, HttpMethod.DELETE, "/categories/" + food, null)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("CATEGORY_IN_USE"));
  }

  @Test
  void criaReceitaDivididaEmContaERejeitaReceitaDivididaEmCartao() throws Exception {
    Map<String, Object> okBody =
        api.variableBody("Pagamento", "1000.00", checking, salary, "2026-11-10", "2026-11-10");
    okBody.put("splits", List.of(split(salary, "700.00", null), split(bonus, "300.00", "Meta")));

    JsonNode group =
        api.json(
            api.call(ana, HttpMethod.POST, "/transaction-groups", okBody)
                .andExpect(status().isCreated())
                .andExpect(matchesContract()));
    assertThat(group.get("transactions").get(0).get("splits").size()).isEqualTo(2);

    Map<String, Object> cardBody =
        api.variableBody("Receita Cartão", "500.00", card, salary, "2026-11-05", null);
    cardBody.put("splits", List.of(split(salary, "300.00", null), split(bonus, "200.00", null)));

    api.call(ana, HttpMethod.POST, "/transaction-groups", cardBody)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());
  }

  @Test
  void parceladoComSplitRateiaProporcionalmenteEAntecipacaoComDescontoReescalonaSplits()
      throws Exception {
    Map<String, Object> body =
        api.groupBody("INSTALLMENT", "Compra Grande", "100.00", card, food, "2026-11-05", null);
    body.put("totalInstallments", 3);
    body.put("splits", List.of(split(food, "60.00", "Mercado"), split(cleaning, "40.00", "Casa")));

    JsonNode group =
        api.json(
            api.call(ana, HttpMethod.POST, "/transaction-groups", body)
                .andExpect(status().isCreated())
                .andExpect(matchesContract()));
    long groupId = group.get("id").asLong();

    JsonNode txs = group.get("transactions");
    assertThat(txs.size()).isEqualTo(3);
    // Parcela 1: 33.34 -> 20.01 + 13.33
    assertThat(txs.get(0).get("amount").asText()).isEqualTo("33.34");
    assertThat(txs.get(0).get("splits").get(0).get("amount").asText()).isEqualTo("20.01");
    assertThat(txs.get(0).get("splits").get(1).get("amount").asText()).isEqualTo("13.33");
    // Parcelas 2 e 3: 33.33 -> 20.00 + 13.33
    assertThat(txs.get(1).get("amount").asText()).isEqualTo("33.33");
    assertThat(txs.get(1).get("splits").get(0).get("amount").asText()).isEqualTo("20.00");
    assertThat(txs.get(1).get("splits").get(1).get("amount").asText()).isEqualTo("13.33");

    // Antecipa parcela 2 (33.33) para 2026-11 com desconto de 3.33 -> novo valor 30.00 -> 18.01 +
    // 11.99
    long tx2Id = txs.get(1).get("id").asLong();
    JsonNode after =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/transaction-groups/" + groupId + "/anticipate",
                    Map.of(
                        "transactionIds", List.of(tx2Id),
                        "targetReferenceMonth", "2026-11",
                        "discountAmount", "3.33"))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    JsonNode tx2After = after.get("transactions").get(1);
    assertThat(tx2After.get("amount").asText()).isEqualTo("30.00");
    assertThat(tx2After.get("splits").get(0).get("amount").asText()).isEqualTo("18.01");
    assertThat(tx2After.get("splits").get(1).get("amount").asText()).isEqualTo("11.99");
  }

  @Test
  void validacoesRejeitamSomaIncorretaDuplicadasFixoMisturaDeTiposEOutroUsuario() throws Exception {
    // 1. Soma incorreta -> 422
    Map<String, Object> badSum =
        api.variableBody("Mercado", "100.00", checking, food, "2026-11-10", "2026-11-10");
    badSum.put("splits", List.of(split(food, "50.00", null), split(cleaning, "40.00", null)));
    api.call(ana, HttpMethod.POST, "/transaction-groups", badSum)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());

    // 2. Categorias duplicadas -> 422
    Map<String, Object> dup =
        api.variableBody("Mercado", "100.00", checking, food, "2026-11-10", "2026-11-10");
    dup.put("splits", List.of(split(food, "60.00", null), split(food, "40.00", null)));
    api.call(ana, HttpMethod.POST, "/transaction-groups", dup)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());

    // 3. Lançamento FIXED com splits -> 422
    Map<String, Object> fixed =
        api.groupBody("FIXED", "Assinatura", "100.00", checking, food, "2026-11-10", "2026-11-10");
    fixed.put("splits", List.of(split(food, "60.00", null), split(cleaning, "40.00", null)));
    api.call(ana, HttpMethod.POST, "/transaction-groups", fixed)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());

    // 4. Mistura de EXPENSE e INCOME -> 422
    Map<String, Object> mixed =
        api.variableBody("Misto", "100.00", checking, food, "2026-11-10", "2026-11-10");
    mixed.put("splits", List.of(split(food, "60.00", null), split(salary, "40.00", null)));
    api.call(ana, HttpMethod.POST, "/transaction-groups", mixed)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());

    // 5. Categoria de outro usuário -> 404
    Map<String, Object> foreign =
        api.variableBody("Alheio", "100.00", checking, food, "2026-11-10", "2026-11-10");
    foreign.put("splits", List.of(split(food, "60.00", null), split(brunoFood, "40.00", null)));
    api.call(ana, HttpMethod.POST, "/transaction-groups", foreign)
        .andExpect(status().isNotFound())
        .andExpect(matchesContract());
  }

  @Test
  void patchAdicionaEditaERemoveSplitsRespeitandoVersaoEConsistenciaDeValor() throws Exception {
    JsonNode group =
        api.createGroup(
            ana,
            api.variableBody("Farmácia", "100.00", checking, health, "2026-11-10", "2026-11-15"));
    JsonNode tx = group.get("transactions").get(0);
    long txId = tx.get("id").asLong();
    long version = tx.get("version").asLong();

    // 1. Adiciona splits via PATCH
    JsonNode patched1 =
        api.json(
            api.call(
                    ana,
                    HttpMethod.PATCH,
                    "/transactions/" + txId,
                    Map.of(
                        "splits",
                        List.of(split(health, "70.00", "Remédio"), split(cleaning, "30.00", null)),
                        "version",
                        version))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    assertThat(patched1.get("splits").size()).isEqualTo(2);
    long v2 = patched1.get("version").asLong();

    // 2. Alterar amount sem atualizar splits -> 422 (soma diverge)
    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + txId,
            Map.of("amount", "120.00", "version", v2))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());

    // 3. Alterar amount + splits juntos -> 200
    JsonNode patched2 =
        api.json(
            api.call(
                    ana,
                    HttpMethod.PATCH,
                    "/transactions/" + txId,
                    Map.of(
                        "amount",
                        "120.00",
                        "splits",
                        List.of(split(health, "80.00", null), split(food, "40.00", null)),
                        "version",
                        v2))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    assertThat(patched2.get("amount").asText()).isEqualTo("120.00");
    assertThat(patched2.get("splits").size()).isEqualTo(2);
    long v3 = patched2.get("version").asLong();

    // 4. Versão obsoleta -> 409 STALE_VERSION
    api.call(
            ana,
            HttpMethod.PATCH,
            "/transactions/" + txId,
            Map.of("splits", List.of(), "version", version))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STALE_VERSION"));

    // 5. Remover splits com lista vazia -> volta para categoria única
    JsonNode patched3 =
        api.json(
            api.call(
                    ana,
                    HttpMethod.PATCH,
                    "/transactions/" + txId,
                    Map.of("splits", List.of(), "categoryId", health, "version", v3))
                .andExpect(status().isOk())
                .andExpect(matchesContract()));
    assertThat(patched3.has("splits")).isFalse();
    assertThat(patched3.get("categoryId").asLong()).isEqualTo(health);
  }

  @Test
  void dtosDeSplitNuncaVazamDadosEmToString() {
    assertThat(new SplitInput(1L, new BigDecimal("50.00"), "segredo").toString())
        .isEqualTo("SplitInput[REDACTED]");
    assertThat(new SplitResponse(1L, 2L, new BigDecimal("50.00"), "segredo").toString())
        .isEqualTo("SplitResponse[REDACTED]");
  }
}
