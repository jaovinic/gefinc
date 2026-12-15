package com.jvtech.gefinc.goal;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static com.jvtech.gefinc.support.ContractAssertions.responseMatchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/** Aporte e resgate manuais: conta obrigatória, só hoje, com saldo, sem transferência. */
class GoalContributionApiIT extends IntegrationTestBase {

  private GoalSupport goals;
  private TestUser ana;
  private long itau;
  private long wallet;

  @BeforeEach
  void init() throws Exception {
    goals = new GoalSupport(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    itau = goals.checking(ana, "Itaú", "1000.00");
    wallet = goals.cash(ana, "Carteira", "50.00");
  }

  @Test
  void aporteDebitaAContaEOSaldoGeralEResgateCredita() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);

    goals
        .contribute(ana, goal, itau, "300.00")
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.amount").value("300.00"))
        .andExpect(jsonPath("$.accountId").value(itau))
        .andExpect(jsonPath("$.accountName").value("Itaú"))
        .andExpect(jsonPath("$.funding").value("ACCOUNT"))
        .andExpect(jsonPath("$.origin").value("MANUAL"))
        .andExpect(jsonPath("$.contributionDate").value("2026-11-10"))
        .andExpect(jsonPath("$.transferId").doesNotExist());

    assertThat(goals.balance(ana, itau)).isEqualTo("700.00");
    assertThat(goals.total(ana)).isEqualTo("750.00");
    assertThat(goals.current(ana, goal)).isEqualTo("300.00");

    goals
        .contribute(ana, goal, itau, "-100.00")
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.amount").value("-100.00"))
        .andExpect(jsonPath("$.funding").value("ACCOUNT"));

    assertThat(goals.balance(ana, itau)).isEqualTo("800.00");
    assertThat(goals.current(ana, goal)).isEqualTo("200.00");
    assertThat(jdbc.queryForObject("select count(*) from account_transfers", Integer.class))
        .isZero();
    assertThat(jdbc.queryForObject("select count(*) from transactions", Integer.class)).isZero();
    assertThat(
            jdbc.queryForObject(
                "select count(*) from goal_contributions where funding = 'ACCOUNT'", Integer.class))
        .isEqualTo(2);
  }

  @Test
  void saldoInsuficienteRecusaSemDebitoParcialEInformaQuantoHaEQuantoFalta() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);

    goals
        .contribute(ana, goal, wallet, "80.00")
        .andExpect(status().isConflict())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.code").value("INSUFFICIENT_BALANCE"))
        .andExpect(jsonPath("$.subject").value("ACCOUNT"))
        .andExpect(jsonPath("$.accountId").value(wallet))
        .andExpect(jsonPath("$.available").value("50.00"))
        .andExpect(jsonPath("$.required").value("80.00"))
        .andExpect(
            jsonPath("$.detail")
                .value(
                    "Saldo insuficiente na conta Carteira: há R$ 50,00 e são necessários R$ 80,00."));

    assertThat(goals.balance(ana, wallet)).isEqualTo("50.00");
    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
    assertThat(jdbc.queryForObject("select count(*) from goal_contributions", Integer.class))
        .isZero();
  }

  @Test
  void saldoSuficienteConsideraSoORealizadoAteHojeSemPendenciasNemDatasFuturas() throws Exception {
    long other = goals.checking(ana, "Outra", "0.00");
    long salary = goals.api.category(ana, "Salário");
    long food = goals.api.category(ana, "Alimentação");
    // Receita futura, despesa pendente e transferência futura não entram no saldo realizado.
    goals.api.createGroup(
        ana,
        goals.api.variableBody("Receita", "500.00", wallet, salary, "2026-11-01", "2026-11-25"));
    goals.api.createGroup(
        ana, goals.api.variableBody("Conta", "10.00", wallet, food, "2026-11-01", "2026-11-12"));
    goals.api.transfer(ana, itau, wallet, "900.00", "2026-11-20");
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);

    goals
        .contribute(ana, goal, wallet, "51.00")
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("INSUFFICIENT_BALANCE"))
        .andExpect(jsonPath("$.available").value("50.00"));
    goals.contributeOk(ana, goal, wallet, "50.00");
    assertThat(goals.balance(ana, wallet)).isEqualTo("0.00");
    assertThat(goals.balance(ana, other)).isEqualTo("0.00");
  }

  @Test
  void receitaPendenteVencidaHojeELiquidadaAntesDeVerificarOSaldo() throws Exception {
    long empty = goals.checking(ana, "Vazia", "0.00");
    long salary = goals.api.category(ana, "Salário");
    // A receita só vence amanhã: ao chegar o dia ela está pendente e vencida, sem ninguém ter
    // liquidado. Só o settleDue, feito antes da verificação, gera o saldo do aporte.
    goals.api.createGroup(
        ana,
        goals.api.variableBody("Salário", "500.00", empty, salary, "2026-11-01", "2026-11-11"));
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    clock.set(Instant.parse("2026-11-11T15:00:00Z"));
    ana = goals.relogin(ana);
    assertThat(
            jdbc.queryForObject(
                "select status from transactions where account_id = ?", String.class, empty))
        .isEqualTo("PENDING");

    goals.contributeOk(ana, goal, empty, "300.00");

    assertThat(goals.balance(ana, empty)).isEqualTo("200.00");
  }

  @Test
  void contaObrigatoriaComMensagemQueMandaAtualizarOApp() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    // Corpo de um aplicativo antigo: data, transferência e nenhuma conta.
    Map<String, Object> old = new LinkedHashMap<>();
    old.put("amount", "100.00");
    old.put("contributionDate", "2026-11-10");
    old.put("transferAccountId", itau);

    goals
        .api
        .call(ana, HttpMethod.POST, "/goals/" + goal + "/contributions", old)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("accountId"))
        .andExpect(
            jsonPath("$.errors[0].message")
                .value("Escolha a conta. Se o aplicativo não mostrar essa opção, atualize-o."));
    old.put("amount", "-100.00");
    goals
        .api
        .call(ana, HttpMethod.POST, "/goals/" + goal + "/contributions", old)
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("accountId"));
    assertThat(goals.balance(ana, itau)).isEqualTo("1000.00");
  }

  @Test
  void dataOpcionalESoHoje() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);

    for (String date : new String[] {"2026-11-09", "2026-11-11"}) {
      Map<String, Object> body = goals.contributionBody(itau, "10.00");
      body.put("contributionDate", date);
      goals
          .api
          .call(ana, HttpMethod.POST, "/goals/" + goal + "/contributions", body)
          .andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.errors[0].field").value("contributionDate"));
    }
    Map<String, Object> today = goals.contributionBody(itau, "10.00");
    today.put("contributionDate", "2026-11-10");
    goals
        .api
        .call(ana, HttpMethod.POST, "/goals/" + goal + "/contributions", today)
        .andExpect(status().isCreated())
        .andExpect(matchesContract())
        .andExpect(jsonPath("$.contributionDate").value("2026-11-10"));
    goals
        .contribute(ana, goal, itau, "10.00")
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.contributionDate").value("2026-11-10"));
    assertThat(goals.balance(ana, itau)).isEqualTo("980.00");
  }

  @Test
  void valorZeroEContaInelegivelSaoRecusados() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    long card = goals.api.card(ana, "Cartão", 10, 17);
    long store = goals.api.storeCredit(ana, "Loja");
    long inactive = goals.checking(ana, "Antiga", "100.00");
    goals.api.updateAccount(ana, inactive, Map.of("active", false)).andExpect(status().isOk());

    goals
        .contribute(ana, goal, itau, "0.00")
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("amount"));
    goals
        .contribute(ana, goal, card, "10.00")
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("accountId"));
    goals
        .contribute(ana, goal, store, "10.00")
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("accountId"));
    goals
        .contribute(ana, goal, inactive, "10.00")
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.code").value("ACCOUNT_INACTIVE"))
        .andExpect(jsonPath("$.errors[0].field").value("accountId"));
    goals
        .contribute(ana, goal, inactive, "-10.00")
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.code").value("ACCOUNT_INACTIVE"));
    goals.contribute(ana, goal, 999_999L, "10.00").andExpect(status().isNotFound());
  }

  @Test
  void resgateGeraUmaUnicaLinhaNaContaEscolhidaEAcimaDoTotalERecusado() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "100.00");

    goals
        .contribute(ana, goal, itau, "-100.01")
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.errors[0].field").value("amount"));
    assertThat(goals.balance(ana, itau)).isEqualTo("1000.00");

    goals.contributeOk(ana, goal, wallet, "-40.00");

    assertThat(goals.balance(ana, wallet)).isEqualTo("90.00");
    assertThat(goals.current(ana, goal)).isEqualTo("60.00");
    assertThat(jdbc.queryForObject("select count(*) from goal_contributions", Integer.class))
        .isEqualTo(2);
    assertThat(jdbc.queryForObject("select count(*) from account_transfers", Integer.class))
        .isZero();
  }

  @Test
  void resgateDoSaldoInicialEntraNaContaEscolhida() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "500.00");
    // O saldo inicial nunca saiu de conta: criar a meta não mexe em saldo algum.
    assertThat(goals.balance(ana, itau)).isEqualTo("1000.00");
    assertThat(goals.total(ana)).isEqualTo("1050.00");

    goals.contributeOk(ana, goal, itau, "-500.00");

    assertThat(goals.balance(ana, itau)).isEqualTo("1500.00");
    assertThat(goals.current(ana, goal)).isEqualTo("0.00");
  }

  @Test
  void saldoInicialEExternoComOrigemInitialESemConta() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", "500.00");

    JsonNode list = goals.contributions(ana, goal);

    assertThat(list).hasSize(1);
    assertThat(list.get(0).get("funding").asText()).isEqualTo("EXTERNAL");
    assertThat(list.get(0).get("origin").asText()).isEqualTo("INITIAL");
    assertThat(list.get(0).has("accountId")).isFalse();
    assertThat(list.get(0).get("note").asText()).isEqualTo("Saldo inicial");
    goals
        .api
        .call(ana, HttpMethod.GET, "/goals/" + goal + "/contributions", null)
        .andExpect(matchesContract());
  }

  @Test
  void externalAmountSegueOSaldoInicialAindaNaoResgatado() throws Exception {
    // Saldo inicial 500, resgate de 500 (aviso 0) e aporte novo de 300 da conta A: continua 0.
    long first = goals.goalId(ana, "Primeira", "5000.00", "500.00");
    assertThat(goals.external(ana, first)).isEqualTo("500.00");
    goals.contributeOk(ana, first, itau, "-500.00");
    assertThat(goals.external(ana, first)).isEqualTo("0.00");
    goals.contributeOk(ana, first, itau, "300.00");
    assertThat(goals.external(ana, first)).isEqualTo("0.00");
    assertThat(goals.current(ana, first)).isEqualTo("300.00");

    // Saldo inicial 500, aporte de 300 da conta A: 500; depois de resgatar 300: 200.
    long second = goals.goalId(ana, "Segunda", "5000.00", "500.00");
    goals.contributeOk(ana, second, itau, "300.00");
    assertThat(goals.external(ana, second)).isEqualTo("500.00");
    assertThat(goals.current(ana, second)).isEqualTo("800.00");
    goals.contributeOk(ana, second, itau, "-300.00");
    assertThat(goals.external(ana, second)).isEqualTo("200.00");
  }

  @Test
  void metaNaoAtivaNaoAceitaAporteNemResgate() throws Exception {
    JsonNode created = goals.goal(ana, "Viagem", "5000.00", "100.00");
    long goal = created.get("id").asLong();
    goals
        .api
        .call(
            ana,
            HttpMethod.PATCH,
            "/goals/" + goal,
            Map.of("version", created.get("version").asLong(), "status", "ARCHIVED"))
        .andExpect(status().isOk());

    goals.contribute(ana, goal, itau, "10.00").andExpect(status().isUnprocessableEntity());
    goals.contribute(ana, goal, itau, "-10.00").andExpect(status().isUnprocessableEntity());
    assertThat(goals.balance(ana, itau)).isEqualTo("1000.00");
  }

  @Test
  void reenvioComAMesmaChaveNaoDuplicaOAporte() throws Exception {
    long goal = goals.goalId(ana, "Viagem", "5000.00", null);
    String key = UUID.randomUUID().toString();

    JsonNode first =
        goals.api.json(
            goals
                .contributeWithKey(ana, goal, itau, "100.00", key)
                .andExpect(status().isCreated()));
    goals
        .contributeWithKey(ana, goal, itau, "100.00", key)
        .andExpect(status().isCreated())
        .andExpect(header().string("Idempotent-Replayed", "true"))
        .andExpect(jsonPath("$.id").value(first.get("id").asLong()));

    assertThat(goals.balance(ana, itau)).isEqualTo("900.00");
    assertThat(goals.contributions(ana, goal)).hasSize(1);
  }

  @Test
  void clienteAntigoPodeEnviarCamposRemovidosOServidorIgnora() throws Exception {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("name", "Meta antiga");
    body.put("targetAmount", "100.00");
    body.put("linkedAccountId", itau);

    goals
        .api
        .call(ana, HttpMethod.POST, "/goals", body)
        .andExpect(status().isCreated())
        .andExpect(responseMatchesContract())
        .andExpect(jsonPath("$.linkedAccountId").doesNotExist())
        .andExpect(jsonPath("$.linkedAccountName").doesNotExist())
        .andExpect(jsonPath("$.externalAmount").value("0.00"));
  }
}
