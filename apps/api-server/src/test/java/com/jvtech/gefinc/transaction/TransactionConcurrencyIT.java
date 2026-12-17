package com.jvtech.gefinc.transaction;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockHttpServletResponse;

/**
 * Duas operações sobre o mesmo lançamento ao mesmo tempo: a que passa depois tem de enxergar o que
 * a primeira gravou.
 *
 * <p>A prova é determinística, sem {@code sleep}: uma conexão separada trava a conta, as
 * requisições entram na fila dessa trava uma de cada vez (conferido em {@code pg_stat_activity}) e,
 * ao liberá-la, o PostgreSQL as atende na ordem de chegada.
 */
class TransactionConcurrencyIT extends IntegrationTestBase {

  @Autowired private DataSource dataSource;

  private TestApi api;
  private TestUser ana;
  private long checking;
  private long food;
  private long leisure;
  private long health;
  private long group;
  private long first;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    checking = api.checking(ana, "Itaú");
    food = api.category(ana, "Alimentação");
    leisure = api.category(ana, "Lazer");
    health = api.category(ana, "Saúde");
    Map<String, Object> body =
        api.groupBody("INSTALLMENT", "Sofá", "400.00", checking, food, "2026-11-05", "2026-11-05");
    body.put("totalInstallments", 2);
    group = api.createGroup(ana, body).get("id").asLong();
    first =
        jdbc.queryForObject(
            "SELECT id FROM transactions WHERE group_id = ? AND installment_number = 1",
            Long.class,
            group);
  }

  @Test
  void divisaoSobreTelaAnteriorATrocaEmLoteERecusada() throws Exception {
    List<MockHttpServletResponse> responses =
        queued(changeCategoryFromNovember(), divideKeepingFood(versionOf(first)));

    assertThat(responses.get(0).getStatus()).isEqualTo(200);
    assertStale(responses.get(1));
    assertThat(categoryOf(first)).isEqualTo(leisure);
    assertThat(splitCount()).isZero();
    assertSplitsMatchCategory();
  }

  @Test
  void divisaoSobreTelaAnteriorAEdicaoDoGrupoERecusada() throws Exception {
    List<MockHttpServletResponse> responses =
        queued(editGroupCategory(), divideKeepingFood(versionOf(first)));

    assertThat(responses.get(0).getStatus()).isEqualTo(200);
    assertStale(responses.get(1));
    assertThat(categoryOf(first)).isEqualTo(leisure);
    assertThat(splitCount()).isZero();
    assertSplitsMatchCategory();
  }

  @Test
  void pagamentoDuranteAEdicaoDoGrupoNaoReverteACategoria() throws Exception {
    List<MockHttpServletResponse> responses = queued(editGroupCategory(), pay(first));

    assertThat(responses.get(0).getStatus()).isEqualTo(200);
    assertThat(responses.get(1).getStatus()).isEqualTo(200);
    assertThat(statusOf(first)).isEqualTo("PAID");
    assertThat(categoryOf(first)).isEqualTo(leisure);
    assertSplitsMatchCategory();
  }

  @Test
  void estornoDuranteATrocaDeCategoriaNaoReverteACategoria() throws Exception {
    assertThat(pay(first).call().getStatus()).isEqualTo(200);
    Callable<MockHttpServletResponse> change =
        request(
            HttpMethod.PATCH,
            "/transactions/" + first,
            Map.of("categoryId", leisure, "version", versionOf(first)));

    List<MockHttpServletResponse> responses =
        queued(change, request(HttpMethod.POST, "/transactions/" + first + "/unpay", null));

    assertThat(responses.get(0).getStatus()).isEqualTo(200);
    assertThat(responses.get(1).getStatus()).isEqualTo(200);
    assertThat(statusOf(first)).isEqualTo("PENDING");
    assertThat(categoryOf(first)).isEqualTo(leisure);
    assertSplitsMatchCategory();
  }

  // ---- operações ----

  private Callable<MockHttpServletResponse> changeCategoryFromNovember() {
    return request(
        HttpMethod.POST,
        "/transaction-groups/" + group + "/amount-changes",
        Map.of("fromMonth", "2026-11", "categoryId", leisure));
  }

  private Callable<MockHttpServletResponse> editGroupCategory() {
    long version =
        jdbc.queryForObject(
            "SELECT version FROM transaction_groups WHERE id = ?", Long.class, group);
    return request(
        HttpMethod.PUT,
        "/transaction-groups/" + group,
        Map.of("description", "Sofá", "categoryId", leisure, "version", version));
  }

  private Callable<MockHttpServletResponse> divideKeepingFood(long version) {
    return request(
        HttpMethod.PATCH,
        "/transactions/" + first,
        Map.of(
            "splits",
            List.of(
                Map.of("categoryId", food, "amount", "120.00"),
                Map.of("categoryId", health, "amount", "80.00")),
            "version",
            version));
  }

  private Callable<MockHttpServletResponse> pay(long id) {
    return request(
        HttpMethod.POST, "/transactions/" + id + "/pay", Map.of("paymentDate", "2026-11-10"));
  }

  private Callable<MockHttpServletResponse> request(HttpMethod method, String url, Object body) {
    return () -> api.call(ana, method, url, body).andReturn().getResponse();
  }

  // ---- corrida ----

  /** Enfileira as duas requisições na trava da conta, nesta ordem, e devolve as respostas. */
  private List<MockHttpServletResponse> queued(
      Callable<MockHttpServletResponse> firstCall, Callable<MockHttpServletResponse> secondCall)
      throws Exception {
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try (Connection holder = dataSource.getConnection()) {
      holder.setAutoCommit(false);
      try {
        lockAccount(holder);
        Future<MockHttpServletResponse> one = pool.submit(firstCall);
        awaitBlockedOnLock(1);
        Future<MockHttpServletResponse> two = pool.submit(secondCall);
        awaitBlockedOnLock(2);
        holder.commit();
        return List.of(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
      } finally {
        holder.rollback();
      }
    } finally {
      pool.shutdownNow();
    }
  }

  private void lockAccount(Connection holder) throws SQLException {
    try (PreparedStatement statement =
        holder.prepareStatement("SELECT id FROM accounts WHERE id = ? FOR UPDATE")) {
      statement.setLong(1, checking);
      statement.executeQuery().close();
    }
  }

  private void awaitBlockedOnLock(int sessions) {
    await()
        .atMost(Duration.ofSeconds(15))
        .pollInterval(Duration.ofMillis(20))
        .until(
            () ->
                jdbc.queryForObject(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
                            + " AND wait_event_type = 'Lock'",
                        Long.class)
                    >= sessions);
  }

  // ---- conferência ----

  private void assertStale(MockHttpServletResponse response) throws Exception {
    assertThat(response.getStatus()).isEqualTo(409);
    assertThat(objectMapper.readTree(response.getContentAsString()).get("code").asText())
        .isEqualTo("STALE_VERSION");
  }

  /** Em lançamento dividido, a categoria é a da fatia de maior valor (no empate, a primeira). */
  private void assertSplitsMatchCategory() {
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

  private long splitCount() {
    return jdbc.queryForObject(
        "SELECT count(*) FROM transaction_splits WHERE transaction_id = ?", Long.class, first);
  }

  private long versionOf(long id) {
    return jdbc.queryForObject("SELECT version FROM transactions WHERE id = ?", Long.class, id);
  }

  private long categoryOf(long id) {
    return jdbc.queryForObject("SELECT category_id FROM transactions WHERE id = ?", Long.class, id);
  }

  private String statusOf(long id) {
    return jdbc.queryForObject("SELECT status FROM transactions WHERE id = ?", String.class, id);
  }
}
