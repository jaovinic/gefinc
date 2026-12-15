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
  private long card;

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
    card = api.card(ana, "Cartão Ana", 10, 17);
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

    // Recusa cartão como conta vinculada.
    Map<String, Object> invalidGoal = new LinkedHashMap<>();
    invalidGoal.put("name", "Meta Cartão");
    invalidGoal.put("targetAmount", "1000.00");
    invalidGoal.put("linkedAccountId", card);
    api.call(ana, HttpMethod.POST, "/goals", invalidGoal)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("linkedAccountId"));

    // Cria meta com valor inicial, prazo e conta de reserva fora do Saldo Geral.
    Map<String, Object> createBody = new LinkedHashMap<>();
    createBody.put("name", "Reserva de Emergência");
    createBody.put("targetAmount", "12000.00");
    createBody.put("initialAmount", "2000.00");
    createBody.put("targetDate", "2027-08-31");
    createBody.put("linkedAccountId", reserve);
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
                .andExpect(jsonPath("$.linkedAccountId").value(reserve))
                .andExpect(jsonPath("$.linkedAccountName").value("Caixinha CDB"))
                .andExpect(jsonPath("$.linkedAccountIncludeInBalance").value(false))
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
        .andExpect(jsonPath("$[0].note").value("Saldo inicial"));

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
            Map.of("amount", "100.00", "contributionDate", "2026-11-15"))
        .andExpect(status().isUnprocessableEntity());

    // Exclui a meta.
    api.call(ana, HttpMethod.DELETE, "/goals/" + goalId, null).andExpect(status().isNoContent());
    api.call(ana, HttpMethod.GET, "/goals/" + goalId + "/contributions", null)
        .andExpect(status().isNotFound());
  }

  @Test
  void aporteEResgateComTransferenciaAtomicaNaoDistorcemReceitasDespesasEDashboard()
      throws Exception {
    // Define saldo inicial na conta principal para verificar movimentação.
    JsonNode goal =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/goals",
                    Map.of(
                        "name", "Viagem Japão",
                        "targetAmount", "10000.00",
                        "linkedAccountId", reserve,
                        "targetDate", "2027-06-30"))
                .andExpect(status().isCreated())
                .andExpect(matchesContract()));
    long goalId = goal.get("id").asLong();

    // Aporte com transferência automática e Idempotency-Key.
    String idemKey = UUID.randomUUID().toString();
    String depositJson =
        objectMapper.writeValueAsString(
            Map.of(
                "amount", "1500.00",
                "contributionDate", "2026-11-15",
                "note", "Aporte de novembro",
                "transferAccountId", checking));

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
                .andExpect(jsonPath("$.amount").value("1500.00"))
                .andExpect(jsonPath("$.transferId").isNumber()));
    long transferId = deposit.get("transferId").asLong();

    // Replay da mesma Idempotency-Key não duplica aporte nem transferência.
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

    // Verifica que a transferência foi criada corretamente (checking -> reserve).
    api.call(ana, HttpMethod.GET, "/transfers/" + transferId, null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.fromAccountId").value(checking))
        .andExpect(jsonPath("$.toAccountId").value(reserve))
        .andExpect(jsonPath("$.amount").value("1500.00"))
        .andExpect(jsonPath("$.description").value("Aporte: Viagem Japão"));

    // Resgate maior que o acumulado é recusado.
    api.call(
            ana,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of(
                "amount", "-2000.00",
                "contributionDate", "2026-11-16",
                "transferAccountId", checking))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("amount"));

    // Resgate parcial gera transferência reversa (reserve -> checking).
    JsonNode withdraw =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/goals/" + goalId + "/contributions",
                    Map.of(
                        "amount", "-500.00",
                        "contributionDate", "2026-11-16",
                        "transferAccountId", checking))
                .andExpect(status().isCreated())
                .andExpect(matchesContract()));
    long reverseTransferId = withdraw.get("transferId").asLong();

    api.call(ana, HttpMethod.GET, "/transfers/" + reverseTransferId, null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.fromAccountId").value(reserve))
        .andExpect(jsonPath("$.toAccountId").value(checking))
        .andExpect(jsonPath("$.amount").value("500.00"))
        .andExpect(jsonPath("$.description").value("Resgate: Viagem Japão"));

    // Dashboard reflete goalsSummary (1000.00 acumulado) e não cria receitas/despesas falsas.
    api.call(ana, HttpMethod.GET, "/dashboard?month=2026-11", null)
        .andExpect(status().isOk())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.totalMonth").value("0.00"))
        .andExpect(jsonPath("$.totalIncome").value("0.00"))
        .andExpect(jsonPath("$.goalsSummary.activeCount").value(1))
        .andExpect(jsonPath("$.goalsSummary.totalTarget").value("10000.00"))
        .andExpect(jsonPath("$.goalsSummary.totalSaved").value("1000.00"))
        .andExpect(jsonPath("$.goalsSummary.overallProgressPercent").value(10.0))
        .andExpect(jsonPath("$.goalsSummary.topGoals[0].id").value(goalId));

    // Excluir uma transferência mantém a contribuição na meta com transferId nulo (ON DELETE SET
    // NULL).
    api.call(ana, HttpMethod.DELETE, "/transfers/" + transferId, null)
        .andExpect(status().isNoContent());
    api.call(ana, HttpMethod.GET, "/goals/" + goalId + "/contributions", null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(2))
        .andExpect(jsonPath("$[1].transferId").doesNotExist());
  }

  @Test
  void isolamentoMultiUsuarioEExclusaoLgpdEContaVinculada() throws Exception {
    long tempAccount = api.checking(ana, "Conta Temporária");
    JsonNode goal =
        api.json(
            api.call(
                    ana,
                    HttpMethod.POST,
                    "/goals",
                    Map.of(
                        "name", "Notebook",
                        "targetAmount", "5000.00",
                        "initialAmount", "500.00",
                        "linkedAccountId", tempAccount))
                .andExpect(status().isCreated()));
    long goalId = goal.get("id").asLong();

    // Bruno não acessa, não edita, não contribui nem exclui a meta de Ana.
    api.call(bruno, HttpMethod.GET, "/goals/" + goalId + "/contributions", null)
        .andExpect(status().isNotFound());
    api.call(bruno, HttpMethod.PATCH, "/goals/" + goalId, Map.of("version", 0, "name", "Hack"))
        .andExpect(status().isNotFound());
    api.call(
            bruno,
            HttpMethod.POST,
            "/goals/" + goalId + "/contributions",
            Map.of("amount", "10.00", "contributionDate", "2026-11-15"))
        .andExpect(status().isNotFound());
    api.call(bruno, HttpMethod.DELETE, "/goals/" + goalId, null).andExpect(status().isNotFound());

    // Bruno não consegue vincular a conta de Ana em sua própria meta.
    api.call(
            bruno,
            HttpMethod.POST,
            "/goals",
            Map.of("name", "Meta Bruno", "targetAmount", "100.00", "linkedAccountId", reserve))
        .andExpect(status().isNotFound());

    // Excluir a conta vinculada (sem lançamentos) apenas limpa linked_account_id na meta (ON DELETE
    // SET NULL).
    api.call(ana, HttpMethod.DELETE, "/accounts/" + tempAccount, null)
        .andExpect(status().isNoContent());
    api.call(ana, HttpMethod.GET, "/goals", null)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items[0].id").value(goalId))
        .andExpect(jsonPath("$.items[0].linkedAccountId").doesNotExist());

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
