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
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockHttpServletResponse;

/**
 * A liquidação de receitas vencidas trava a conta antes das linhas, na mesma ordem das edições
 * (issue #70). A edição concorrente é uma conexão separada: trava a conta e depois grava a receita.
 */
class IncomeSettlementLockOrderIT extends IntegrationTestBase {

  @Autowired private DataSource dataSource;

  @Test
  void liquidacaoNaoSeguraAReceitaEnquantoEsperaAConta() throws Exception {
    TestApi api = new TestApi(mockMvc, objectMapper);
    TestUser ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    long checking = api.checking(ana, "Itaú");
    long salary = api.category(ana, "Salário");
    long income =
        api.createGroup(
                ana,
                api.variableBody("Salário", "100.00", checking, salary, "2026-11-01", "2026-11-20"))
            .get("transactions")
            .get(0)
            .get("id")
            .asLong();
    long food = api.category(ana, "Alimentação");
    long expense =
        api.createGroup(
                ana,
                api.variableBody("Mercado", "50.00", checking, food, "2026-11-01", "2026-11-25"))
            .get("transactions")
            .get(0)
            .get("id")
            .asLong();
    // Vence "hoje" sem passar pela API, para a próxima requisição encontrá-la por liquidar.
    jdbc.update("UPDATE transactions SET due_date = DATE '2026-11-10' WHERE id = ?", income);

    ExecutorService pool = Executors.newSingleThreadExecutor();
    try (Connection editor = dataSource.getConnection()) {
      editor.setAutoCommit(false);
      try {
        execute(editor, "SELECT id FROM accounts WHERE id = ? FOR UPDATE", checking);
        Future<MockHttpServletResponse> payment =
            pool.submit(
                () ->
                    api.call(
                            ana,
                            HttpMethod.POST,
                            "/transactions/" + expense + "/pay",
                            Map.of("paymentDate", "2026-11-10"))
                        .andReturn()
                        .getResponse());
        awaitBlockedOnLock();
        // Com a ordem invertida, o PostgreSQL detecta o ciclo aqui e cancela um dos dois.
        execute(editor, "UPDATE transactions SET version = version WHERE id = ?", income);
        editor.commit();

        assertThat(payment.get(30, TimeUnit.SECONDS).getStatus()).isEqualTo(200);
      } finally {
        editor.rollback();
      }
    } finally {
      pool.shutdownNow();
    }
    assertThat(
            jdbc.queryForObject(
                "SELECT status FROM transactions WHERE id = ?", String.class, income))
        .isEqualTo("PAID");
  }

  private static void execute(Connection connection, String sql, long id) throws SQLException {
    try (PreparedStatement statement = connection.prepareStatement(sql)) {
      statement.setLong(1, id);
      statement.execute();
    }
  }

  private void awaitBlockedOnLock() {
    await()
        .atMost(Duration.ofSeconds(15))
        .pollInterval(Duration.ofMillis(20))
        .until(
            () ->
                jdbc.queryForObject(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
                            + " AND wait_event_type = 'Lock'",
                        Long.class)
                    >= 1);
  }
}
