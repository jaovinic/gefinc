package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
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
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

class GoalIT extends IntegrationTestBase {

  @Autowired private AccountErasureService erasure;
  @Autowired private UserRepository usersRepo;

  private TestApi api;
  private TestUsers users;
  private TestUser ana;
  private TestUser bruno;
  private long checking;
  private long reserve;

  @BeforeEach
  void init() throws Exception {
    clock.set(Instant.parse("2026-11-15T12:00:00Z"));
    api = new TestApi(mockMvc, objectMapper);
    users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("goals-ana@example.com");
    bruno = users.registerAndLogin("goals-bruno@example.com");
    checking = api.checking(ana, "Conta Principal");
    Map<String, Object> reserveBody = new LinkedHashMap<>();
    reserveBody.put("name", "Caixinha CDB");
    reserveBody.put("type", "CHECKING");
    reserveBody.put("holderType", "PF");
    reserveBody.put("includeInBalance", false);
    reserve = api.postAccount(ana, reserveBody).get("id").asLong();
  }

  @Test
  void cicloCompletoDeMetaComConcorrenciaOtimistaEValidacoes() throws Exception {
    // Sem metas: resumo zerado.
    api.call(ana, HttpMethod.GET, "/goals", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.activeCount").value(0))
        .andExpect(jsonPath("$.totalTarget").value("0.00"))
        .andExpect(jsonPath("$.totalSaved").value("0.00"))
        .andExpect(jsonPath("$.items.length()").value(0));

    // Recusa caractere NUL (\u0000) em nome (422, nunca 500).
    api.call(
            ana,
            HttpMethod.POST,
            "/goals",
            Map.of("name", "Meta\u0000Invalida", "targetAmount", "1000.00"))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("name"));

    // Cria meta com valor inicial e prazo; a meta não tem conta vinculada.
    Map<String, Object> createBody = new LinkedHashMap<>();
    createBody.put("name", "Reserva de Emergência");
    createBody.put("targetAmount", "12000.00");
    createBody.put("initialAmount", "2000.00");
    createBody.put("targetDate", "2027-08-31");
    createBody.put("icon", "shield");
    createBody.put("colorHex", "#1a7f37");

    JsonNode created =
        api.json(
            api.call(ana, HttpMethod.POST, "/goals", createBody)
                .andExpect(status().isCreated())
                .andExpect(matchesContract())
                .andExpect(jsonPath("$.name").value("Reserva de Emergência"))
                .andExpect(jsonPath("$.targetAmount").value("12000.00"))
                .andExpect(jsonPath("$.currentAmount").value("2000.00"))
                .andExpect(jsonPath("$.remainingAmount").value("10000.00"))
                .andExpect(jsonPath("$.linkedAccountId").doesNotExist())
                .andExpect(jsonPath("$.externalAmount").value("2000.00"))
                .andExpect(jsonPath("$.colorHex").value("#1A7F37"))
                .andExpect(jsonPath("$.status").value("ACTIVE"))
                .andExpect(jsonPath("$.monthsRemaining").value(10))
                .andExpect(jsonPath("$.suggestedMonthlyContribution").value("1000.00"))
                .andExpect(jsonPath("$.paceStatus").value("AHEAD")));

    long goalId = created.get("id").asLong();
    long version = created.get("version").asLong();

    // Histórico contém o aporte inicial.
    api.call(ana, HttpMethod.GET, "/goals/" + goalId + "/contributions", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].amount").value("2000.00"))
        .andExpect(jsonPath("$[0].note").value("Saldo inicial"))
        .andExpect(jsonPath("$[0].funding").value("EXTERNAL"))
        .andExpect(jsonPath("$[0].origin").value("INITIAL"));

    // PATCH com versão correta atualiza e incrementa versão.
    Map<String, Object> patch = new LinkedHashMap<>();
    patch.put("version", version);
    patch.put("name", "Reserva 12 meses");
    patch.put("colorHex", "");
    JsonNode updated =
        api.json(
            api.call(ana, HttpMethod.PATCH, "/goals/" + goalId, patch)
                .andExpect(status().isOk())
                .andExpect(matchesContract())
                .andExpect(jsonPath("$.name").value("Reserva 12 meses"))
                .andExpect(jsonPath("$.colorHex").doesNotExist()));
    long newVersion = updated.get("version").asLong();
    assertThat(newVersion).isGreaterThan(version);

    // PATCH com versão antiga retorna 409 STALE_VERSION.
    Map<String, Object> stalePatch = new LinkedHashMap<>();
    stalePatch.put("version", version);
    stalePatch.put("name", "Conflito");
    api.call(ana, HttpMethod.PATCH, "/goals/" + goalId, stalePatch)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STALE_VERSION"));

    // Arquivar e filtrar por status.
    api.call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goalId,
            Map.of("version", newVersion, "status", "ARCHIVED"))
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.status").value("ARCHIVED"))
        .andExpect(jsonPath("$.paceStatus").doesNotExist());

    api.call(ana, HttpMethod.GET, "/goals?status=ACTIVE", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.activeCount").value(0))
        .andExpect(jsonPath("$.items.length()").value(0));

    api.call(ana, HttpMethod.GET, "/goals?status=ARCHIVED", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.items.length()").value(1));

    // Meta arquivada recusa aporte.
    api.call(
            ana,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of("amount", "100.00", "accountId", checking))
        .andExpect(status().isUnprocessableEntity());

    // Meta com dinheiro não é excluída: reativa, resgata tudo para uma conta e então exclui.
    JsonNode archived = api.get(ana, "/goals?status=ARCHIVED").get("items").get(0);
    api.call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goalId,
            Map.of("version", archived.get("version").asLong(), "status", "ACTIVE"))
        .andExpect(status().isOk());
    api.call(ana, HttpMethod.DELETE, "/goals/" + goalId, null)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("GOAL_HAS_BALANCE"));
    api.call(
            ana,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of("amount", "-2000.00", "accountId", checking))
        .andExpect(status().isCreated());
    api.call(ana, HttpMethod.DELETE, "/goals/" + goalId, null).andExpect(status().isNoContent());
    api.call(ana, HttpMethod.GET, "/goals/" + goalId + "/contributions", null)
        .andExpect(status().isNotFound());
  }

  @Test
  void aporteEResgateMovimentamContasSemTransferenciaNemReceitaEDespesaENaoMudamOStatus()
      throws Exception {
    Map<String, Object> fundedBody = new LinkedHashMap<>();
    fundedBody.put("name", "Conta Cheia");
    fundedBody.put("type", "CHECKING");
    fundedBody.put("holderType", "PF");
    fundedBody.put("openingBalance", "5000.00");
    long funded = api.postAccount(ana, fundedBody).get("id").asLong();
    JsonNode goal =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/goals",
                    Map.of(
                        "name",
                        "Viagem Japão",
                        "targetAmount",
                        "1000.00",
                        "targetDate",
                        "2027-06-30"))
                .andExpect(status().isCreated())
                .andExpect(matchesContract()));
    long goalId = goal.get("id").asLong();

    // Aporte com Idempotency-Key.
    String idemKey = UUID.randomUUID().toString();
    String depositJson =
        objectMapper.writeValueAsString(
            Map.of("amount", "1000.00", "accountId", funded, "note", "Aporte de novembro"));
    JsonNode deposit =
        api.json(
            mockMvc
                .perform(
                    post("/goals/" + goalId + "/contributions")
                        .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                        .header("Idempotency-Key", idemKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(depositJson))
                .andExpect(status().isCreated())
                .andExpect(matchesContract())
                .andExpect(jsonPath("$.amount").value("1000.00"))
                .andExpect(jsonPath("$.accountId").value(funded))
                .andExpect(jsonPath("$.transferId").doesNotExist()));

    // Replay da mesma Idempotency-Key não duplica o aporte.
    mockMvc
        .perform(
            post("/goals/" + goalId + "/contributions")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .header("Idempotency-Key", idemKey)
                .contentType(MediaType.APPLICATION_JSON)
                .content(depositJson))
        .andExpect(status().isCreated())
        .andExpect(header().string("Idempotent-Replayed", "true"))
        .andExpect(jsonPath("$.id").value(deposit.get("id").asLong()));
    assertThat(api.balanceOf(ana, funded)).isEqualTo("4000.00");

    // Atingir o valor-alvo não muda o status da meta.
    api.call(ana, HttpMethod.GET, "/goals", null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items[0].status").value("ACTIVE"))
        .andExpect(jsonPath("$.items[0].currentAmount").value("1000.00"))
        .andExpect(jsonPath("$.items[0].progressPercent").value(100.0));

    // Resgate maior que o acumulado é recusado.
    api.call(
            ana,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of("amount", "-2000.00", "accountId", checking))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("amount"));

    // Resgate parcial credita a conta escolhida.
    api.call(
            ana,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of("amount", "-500.00", "accountId", checking))
        .andExpect(status().isCreated())
        .andExpect(matchesContract());
    assertThat(api.balanceOf(ana, checking)).isEqualTo("500.00");

    // Painel reflete goalsSummary e não cria receitas nem despesas.
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalMonth").value("0.00"))
        .andExpect(jsonPath("$.totalIncome").value("0.00"))
        .andExpect(jsonPath("$.goalsSummary.activeCount").value(1))
        .andExpect(jsonPath("$.goalsSummary.totalTarget").value("1000.00"))
        .andExpect(jsonPath("$.goalsSummary.totalSaved").value("500.00"))
        .andExpect(jsonPath("$.goalsSummary.overallProgressPercent").value(50.0))
        .andExpect(jsonPath("$.goalsSummary.topGoals[0].id").value(goalId));

    // A meta nunca cria transferência nem lançamento.
    assertThat(jdbc.queryForObject("select count(*) from account_transfers", Integer.class))
        .isZero();
    assertThat(jdbc.queryForObject("select count(*) from transactions", Integer.class)).isZero();
    assertThat(
            jdbc.queryForObject(
                "select count(*) from goal_contributions where transfer_id is not null",
                Integer.class))
        .isZero();
  }

  @Test
  void isolamentoMultiUsuarioEExclusaoLgpdComLinhasDeConta() throws Exception {
    JsonNode goal =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/goals",
                    Map.of(
                        "name", "Notebook", "targetAmount", "5000.00", "initialAmount", "500.00"))
                .andExpect(status().isCreated()));
    long goalId = goal.get("id").asLong();
    api.call(
            ana,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of("amount", "-100.00", "accountId", checking))
        .andExpect(status().isCreated());

    // Bruno não acessa, não edita, não contribui nem exclui a meta de Ana.
    api.call(bruno, HttpMethod.GET, "/goals/" + goalId + "/contributions", null)
        .andExpect(status().isNotFound());
    api.call(bruno, HttpMethod.PATCH, "/goals/" + goalId, Map.of("version", 0, "name", "Hack"))
        .andExpect(status().isNotFound());
    api.call(
            bruno,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of("amount", "10.00", "accountId", checking))
        .andExpect(status().isNotFound());
    api.call(bruno, HttpMethod.DELETE, "/goals/" + goalId, null).andExpect(status().isNotFound());

    // Exclusão LGPD de Ana remove metas e contribuições em cascata.
    User anaEntity = usersRepo.findById(ana.id()).orElseThrow();
    erasure.erase(anaEntity, null, ActorKind.SYSTEM, null, "Teste LGPD metas");
    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM financial_goals WHERE user_id = ?", Integer.class, ana.id()))
        .isZero();
    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM goal_contributions WHERE user_id = ?",
                Integer.class,
                ana.id()))
        .isZero();
  }
}
