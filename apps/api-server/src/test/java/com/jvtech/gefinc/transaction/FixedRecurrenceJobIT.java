package com.jvtech.gefinc.transaction;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpMethod;

@ExtendWith(OutputCaptureExtension.class)
class FixedRecurrenceJobIT extends IntegrationTestBase {

  @Autowired private FixedRecurrenceJob job;

  private TestApi api;
  private TestUser ana;
  private long checking;
  private long food;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    checking = api.checking(ana, "Itaú");
    food = api.category(ana, "Alimentação");
  }

  private int count(long groupId) {
    return jdbc.queryForObject(
        "SELECT count(*) FROM transactions WHERE group_id = ?", Integer.class, groupId);
  }

  private String lastMonth(long groupId) {
    return jdbc.queryForObject(
        "SELECT to_char(max(reference_month), 'YYYY-MM') FROM transactions WHERE group_id = ?",
        String.class,
        groupId);
  }

  @Test
  void completaAJanelaDeDozeMesesAcompanhandoOTempoEEIdempotente() throws Exception {
    long id =
        api.createGroup(
                ana, api.fixedBody("Internet", "99.90", checking, food, "2026-11-05", "2026-11-05"))
            .get("id")
            .asLong();
    assertThat(count(id)).isEqualTo(12);
    assertThat(lastMonth(id)).isEqualTo("2027-10");

    assertThat(job.topUp()).isZero(); // nada a completar ainda

    clock.advance(Duration.ofDays(61)); // 2027-01-10: horizonte vai a 2027-12
    assertThat(job.topUp()).isEqualTo(2);
    assertThat(count(id)).isEqualTo(14);
    assertThat(lastMonth(id)).isEqualTo("2027-12");

    assertThat(job.topUp()).isZero(); // idempotente
    assertThat(count(id)).isEqualTo(14);
  }

  @Test
  void novasOcorrenciasUsamOValorAtualDoGrupo() throws Exception {
    JsonNode group =
        api.createGroup(
            ana, api.fixedBody("Internet", "99.90", checking, food, "2026-11-05", "2026-11-05"));
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + group.get("id").asLong() + "/amount-changes",
            Map.of("fromMonth", "2026-11", "amount", "110.00"))
        .andReturn();

    clock.advance(Duration.ofDays(61));
    job.topUp();

    String amount =
        jdbc.queryForObject(
            "SELECT amount::text FROM transactions WHERE group_id = ? ORDER BY installment_number DESC LIMIT 1",
            String.class,
            group.get("id").asLong());
    assertThat(amount).isEqualTo("110.00");
  }

  @Test
  void ignoraGruposEncerradosEGruposDeContaInativa() throws Exception {
    long ended =
        api.createGroup(
                ana, api.fixedBody("Antigo", "10.00", checking, food, "2026-11-05", "2026-11-05"))
            .get("id")
            .asLong();
    api.call(
            ana,
            HttpMethod.POST,
            "/transaction-groups/" + ended + "/end",
            Map.of("endMonth", "2027-02"))
        .andReturn();
    long inactiveAccount = api.checking(ana, "Conta velha");
    long onInactive =
        api.createGroup(
                ana,
                api.fixedBody("Parado", "10.00", inactiveAccount, food, "2026-11-05", "2026-11-05"))
            .get("id")
            .asLong();
    api.updateAccount(ana, inactiveAccount, Map.of("active", false)).andReturn();
    int endedBefore = count(ended);
    int inactiveBefore = count(onInactive);

    clock.advance(Duration.ofDays(120));
    job.topUp();

    assertThat(count(ended)).isEqualTo(endedBefore);
    assertThat(count(onInactive)).isEqualTo(inactiveBefore);
  }

  private long recurring(String frequency, String date) throws Exception {
    Map<String, Object> body = api.fixedBody("Diarista", "100.00", checking, food, date, date);
    body.put("recurrenceFrequency", frequency);
    return api.createGroup(ana, body).get("id").asLong();
  }

  private int distinctNumbers(long groupId) {
    return jdbc.queryForObject(
        "SELECT count(DISTINCT installment_number) FROM transactions WHERE group_id = ?",
        Integer.class,
        groupId);
  }

  @Test
  void completaCadaRepeticaoSemDuplicar() throws Exception {
    long weekly = recurring("WEEKLY", "2026-11-05");
    long biweekly = recurring("BIWEEKLY", "2026-11-05");
    long annual = recurring("ANNUAL", "2026-11-05");

    assertThat(job.topUp()).isZero();
    clock.advance(Duration.ofDays(61)); // 2027-01-10: horizonte vai a 2027-12

    job.topUp();
    assertThat(job.topUp()).isZero();

    assertThat(count(weekly)).isEqualTo(61).isEqualTo(distinctNumbers(weekly));
    assertThat(lastMonth(weekly)).isEqualTo("2027-12");
    assertThat(count(biweekly)).isEqualTo(31).isEqualTo(distinctNumbers(biweekly));
    // Já há a ocorrência de 11/2027 à frente.
    assertThat(count(annual)).isEqualTo(2);
  }

  @Test
  void limiteValePorExecucaoENaoCalaOSemanalAntigo() throws Exception {
    long weekly = recurring("WEEKLY", "2026-11-05");

    clock.advance(Duration.ofDays(365L * 25));

    assertThat(job.topUp()).isEqualTo(1200);
    assertThat(job.topUp()).isPositive();
    assertThat(job.topUp()).isZero();
    assertThat(count(weekly)).isGreaterThan(1252);
  }

  @Test
  void falhaEmUmGrupoNaoImpedeOsDemaisEOLogTrazSoAContagem(CapturedOutput output) throws Exception {
    long broken = recurring("MONTHLY", "2026-11-05");
    long alsoBroken = recurring("MONTHLY", "2026-11-05");
    long healthy = recurring("MONTHLY", "2026-11-05");
    // Ocupa o mês que a rotina geraria em seguida: a inserção viola a unicidade no commit.
    jdbc.update(
        "UPDATE transactions SET due_date = '2027-11-05', reference_month = '2027-11-01',"
            + " month_slot = '2027-11-01' WHERE group_id IN (?, ?) AND installment_number = 1",
        broken,
        alsoBroken);

    clock.advance(Duration.ofDays(31)); // horizonte: 2027-11

    assertThat(job.topUp()).isEqualTo(1);
    assertThat(count(broken)).isEqualTo(12);
    assertThat(count(alsoBroken)).isEqualTo(12);
    assertThat(count(healthy)).isEqualTo(13);
    // A consulta é entre usuários (constituição): uma linha só, sem ids de grupo ou de usuário.
    assertThat(output.getOut().lines().filter(line -> line.contains("Falha ao completar")))
        .singleElement()
        .asString()
        .containsPattern("Falha ao completar 2 lançamento\\(s\\) fixo\\(s\\): \\w+Exception$");
  }

  @Test
  void esperaATravaDoGrupoAntesDeGerar() throws Exception {
    long id = recurring("MONTHLY", "2026-11-05");
    clock.advance(Duration.ofDays(31));

    CompletableFuture<Integer> run;
    try (Connection other = jdbc.getDataSource().getConnection()) {
      other.setAutoCommit(false);
      try (PreparedStatement lock =
          other.prepareStatement(
              "SELECT id FROM transaction_groups WHERE id = ? FOR NO KEY UPDATE")) {
        lock.setLong(1, id);
        lock.executeQuery();
      }
      run = CompletableFuture.supplyAsync(job::topUp);
      Thread.sleep(700);
      assertThat(run).isNotDone();
      other.rollback();
    }
    assertThat(run.get(10, TimeUnit.SECONDS)).isEqualTo(1);
  }
}
