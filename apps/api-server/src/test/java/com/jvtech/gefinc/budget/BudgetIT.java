package com.jvtech.gefinc.budget;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.admin.audit.ActorKind;
import com.jvtech.gefinc.admin.deletion.AccountErasureService;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import com.jvtech.gefinc.user.User;
import com.jvtech.gefinc.user.UserRepository;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;

class BudgetIT extends IntegrationTestBase {

  @Autowired private AccountErasureService erasure;
  @Autowired private UserRepository usersRepo;
  @Autowired private JdbcTemplate jdbc;

  private TestApi api;
  private TestUsers users;
  private TestUser ana;
  private TestUser bruno;
  private long checking;
  private long food;
  private long transport;
  private long leisure;
  private long salary;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-15T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("budgets-ana@example.com");
    bruno = users.registerAndLogin("budgets-bruno@example.com");
    checking = api.checking(ana, "Conta Principal");
    food = api.category(ana, "Alimentação");
    transport = api.category(ana, "Transporte");
    leisure = api.category(ana, "Lazer");
    salary = api.category(ana, "Salário");
  }

  @Test
  void recusaMesForaDaFaixaAceita() throws Exception {
    for (String month : new String[] {"1899-12", "2201-01"}) {
      api.call(ana, HttpMethod.GET, "/budgets?month=" + month, null)
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[0].field").value("month"));
      api.call(
              ana,
              HttpMethod.PUT,
              "/budgets/" + food + "?month=" + month,
              budgetBody("10.00", null))
          .andExpect(status().isUnprocessableEntity());
      api.call(ana, HttpMethod.PUT, "/budgets/" + food, budgetBody("10.00", month))
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[0].field").value("referenceMonth"));
      api.call(ana, HttpMethod.DELETE, "/budgets/" + food + "?month=" + month, null)
          .andExpect(status().isUnprocessableEntity());
    }
    for (String month : new String[] {"1900-01", "2200-12"}) {
      api.call(ana, HttpMethod.GET, "/budgets?month=" + month, null).andExpect(status().isOk());
    }
  }

  @Test
  void gerenciaOrcamentoPadraoOverrideMensalEStatusDeConsumo() throws Exception {
    // Sem orçamentos ainda: resumo zerado.
    api.call(ana, HttpMethod.GET, "/budgets?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalBudgeted").value("0.00"))
        .andExpect(jsonPath("$.totalSpent").value("0.00"))
        .andExpect(jsonPath("$.totalRemaining").value("0.00"))
        .andExpect(jsonPath("$.status").value("OK"))
        .andExpect(jsonPath("$.items.length()").value(0));

    // Define orçamentos padrão para Alimentação (1000), Transporte (500) e Lazer (200).
    api.call(
            ana, HttpMethod.PUT, "/budgets/" + food + "?month=2026-11", budgetBody("1000.00", null))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.limitAmount").value("1000.00"))
        .andExpect(jsonPath("$.scope").value("DEFAULT"))
        .andExpect(jsonPath("$.hasDefault").value(true))
        .andExpect(jsonPath("$.status").value("OK"));

    api.call(
            ana,
            HttpMethod.PUT,
            "/budgets/" + transport + "?month=2026-11",
            budgetBody("500.00", null))
        .andExpect(status().isOk())
        .andExpect(matchesContract());

    api.call(
            ana,
            HttpMethod.PUT,
            "/budgets/" + leisure + "?month=2026-11",
            budgetBody("200.00", null))
        .andExpect(status().isOk())
        .andExpect(matchesContract());

    // Lança despesas em 2026-11:
    // Alimentação: 500 (50% -> OK)
    // Transporte: 420 (84% -> WARNING)
    // Lazer: 250 (125% -> EXCEEDED)
    api.createGroup(
        ana, api.variableBody("Mercado", "500.00", checking, food, "2026-11-05", "2026-11-05"));
    api.createGroup(
        ana, api.variableBody("Uber", "420.00", checking, transport, "2026-11-06", "2026-11-06"));
    api.createGroup(
        ana, api.variableBody("Cinema", "250.00", checking, leisure, "2026-11-07", "2026-11-07"));

    // Ordenação: maior usagePercent primeiro (Lazer 125%, Transporte 84%, Alimentação 50%).
    // Total orçado: 1700.00, gasto: 1170.00, restante: 530.00 (68.8% -> OK).
    api.call(ana, HttpMethod.GET, "/budgets?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalBudgeted").value("1700.00"))
        .andExpect(jsonPath("$.totalSpent").value("1170.00"))
        .andExpect(jsonPath("$.totalRemaining").value("530.00"))
        .andExpect(jsonPath("$.status").value("OK"))
        .andExpect(jsonPath("$.items[0].categoryId").value(leisure))
        .andExpect(jsonPath("$.items[0].status").value("EXCEEDED"))
        .andExpect(jsonPath("$.items[0].remainingAmount").value("-50.00"))
        .andExpect(jsonPath("$.items[0].usagePercent").value(125.0))
        .andExpect(jsonPath("$.items[1].categoryId").value(transport))
        .andExpect(jsonPath("$.items[1].status").value("WARNING"))
        .andExpect(jsonPath("$.items[1].remainingAmount").value("80.00"))
        .andExpect(jsonPath("$.items[1].usagePercent").value(84.0))
        .andExpect(jsonPath("$.items[2].categoryId").value(food))
        .andExpect(jsonPath("$.items[2].status").value("OK"))
        .andExpect(jsonPath("$.items[2].remainingAmount").value("500.00"))
        .andExpect(jsonPath("$.items[2].usagePercent").value(50.0));

    // Override pontual para dezembro (2026-12) em Alimentação: 1500.00.
    api.call(ana, HttpMethod.PUT, "/budgets/" + food, budgetBody("1500.00", "2026-12"))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.limitAmount").value("1500.00"))
        .andExpect(jsonPath("$.scope").value("MONTHLY"))
        .andExpect(jsonPath("$.hasDefault").value(true))
        .andExpect(jsonPath("$.defaultLimitAmount").value("1000.00"))
        .andExpect(jsonPath("$.referenceMonth").value("2026-12"));

    // Em 2026-11 continua valendo o padrão (1000.00); em 2026-12 vale o override (1500.00).
    api.call(ana, HttpMethod.GET, "/budgets?month=2026-12", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalBudgeted").value("2200.00"))
        .andExpect(
            jsonPath("$.items[?(@.categoryId == " + food + ")].limitAmount").value("1500.00"))
        .andExpect(jsonPath("$.items[?(@.categoryId == " + food + ")].scope").value("MONTHLY"));

    // Remove o override de dezembro -> volta para o padrão (1000.00).
    api.call(ana, HttpMethod.DELETE, "/budgets/" + food + "?month=2026-12", null)
        .andExpect(status().isNoContent());

    api.call(ana, HttpMethod.GET, "/budgets?month=2026-12", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalBudgeted").value("1700.00"))
        .andExpect(
            jsonPath("$.items[?(@.categoryId == " + food + ")].limitAmount").value("1000.00"))
        .andExpect(jsonPath("$.items[?(@.categoryId == " + food + ")].scope").value("DEFAULT"));

    // Remove o padrão de Lazer -> deixa de aparecer no resumo.
    api.call(ana, HttpMethod.DELETE, "/budgets/" + leisure, null).andExpect(status().isNoContent());

    api.call(ana, HttpMethod.GET, "/budgets?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.items.length()").value(2));
  }

  @Test
  void rejeitaCategoriaDeReceitaECategoriaDeOutroUsuario() throws Exception {
    // Categoria de receita -> 422
    api.call(ana, HttpMethod.PUT, "/budgets/" + salary, budgetBody("500.00", null))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());

    // Categoria de outro usuário -> 404
    api.call(bruno, HttpMethod.PUT, "/budgets/" + food, budgetBody("500.00", null))
        .andExpect(status().isNotFound())
        .andExpect(matchesContract());

    // Valor inválido -> 422
    api.call(ana, HttpMethod.PUT, "/budgets/" + food, budgetBody("0.00", null))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(matchesContract());
  }

  @Test
  void exclusaoDeCategoriaEExclusaoLgpdRemovemOrcamentos() throws Exception {
    // Cria categoria temporária sem lançamentos e define orçamento para ela.
    long tempCat =
        api.call(
                ana,
                HttpMethod.POST,
                "/categories",
                Map.of("name", "Pets Temp", "type", "EXPENSE", "colorHex", "#10B981"))
            .andExpect(status().isCreated())
            .andReturn()
            .getResponse()
            .getContentAsString()
            .transform(
                s -> {
                  try {
                    return objectMapper.readTree(s).get("id").asLong();
                  } catch (Exception e) {
                    throw new RuntimeException(e);
                  }
                });

    api.call(ana, HttpMethod.PUT, "/budgets/" + tempCat, budgetBody("300.00", null))
        .andExpect(status().isOk());

    // Exclui categoria -> orçamento deve ser removido junto.
    api.call(ana, HttpMethod.DELETE, "/categories/" + tempCat, null)
        .andExpect(status().isNoContent());

    Integer countAfterCategoryDelete =
        jdbc.queryForObject(
            "SELECT count(*) FROM category_budgets WHERE category_id = ?", Integer.class, tempCat);
    assertThat(countAfterCategoryDelete).isZero();

    // Define orçamento em Alimentação e executa exclusão LGPD da conta.
    api.call(ana, HttpMethod.PUT, "/budgets/" + food, budgetBody("900.00", null))
        .andExpect(status().isOk());
    User anaEntity = usersRepo.findByEmail(ana.email()).orElseThrow();
    long anaId = anaEntity.getId();

    erasure.erase(anaEntity, null, ActorKind.ADMIN, null, "Teste LGPD budgets");

    Integer countAfterErasure =
        jdbc.queryForObject(
            "SELECT count(*) FROM category_budgets WHERE user_id = ?", Integer.class, anaId);
    assertThat(countAfterErasure).isZero();
  }

  @Test
  void orcamentoConsideraFatiasDeLancamentoDivididoSemDuplaContagem() throws Exception {
    api.call(ana, HttpMethod.PUT, "/budgets/" + food, budgetBody("500.00", null))
        .andExpect(status().isOk());
    api.call(ana, HttpMethod.PUT, "/budgets/" + leisure, budgetBody("300.00", null))
        .andExpect(status().isOk());

    Map<String, Object> splitBody =
        api.variableBody("Saída Dividida", "250.00", checking, food, "2026-11-10", "2026-11-10");
    splitBody.put(
        "splits",
        List.of(
            Map.of("categoryId", food, "amount", "150.00"),
            Map.of("categoryId", leisure, "amount", "100.00")));
    api.createGroup(ana, splitBody);

    JsonNode summary =
        api.json(
            api.call(ana, HttpMethod.GET, "/budgets?month=2026-11", null)
                .andExpect(status().isOk())
                .andExpect(matchesContract()));

    assertThat(summary.get("totalSpent").asText()).isEqualTo("250.00");
    Map<Long, String> spentMap = new HashMap<>();
    summary
        .get("items")
        .forEach(i -> spentMap.put(i.get("categoryId").asLong(), i.get("spentAmount").asText()));
    assertThat(spentMap.get(food)).isEqualTo("150.00");
    assertThat(spentMap.get(leisure)).isEqualTo("100.00");

    // Upsert (que usa spentForCategory) também deve retornar apenas a fatia da categoria
    JsonNode upsertLeisure =
        api.json(
            api.call(
                    ana,
                    HttpMethod.PUT,
                    "/budgets/" + leisure + "?viewMonth=2026-11",
                    budgetBody("300.00", null))
                .andExpect(status().isOk()));
    assertThat(upsertLeisure.get("spentAmount").asText()).isEqualTo("100.00");
  }

  private static Map<String, Object> budgetBody(String limitAmount, String referenceMonth) {
    Map<String, Object> body = new HashMap<>();
    body.put("limitAmount", limitAmount);
    body.put("referenceMonth", referenceMonth);
    return body;
  }
}
