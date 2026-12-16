package com.jvtech.gefinc.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import com.jvtech.gefinc.user.UserRepository;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Corrida entre o cancelamento da exclusão e a rotina que apaga as contas vencidas. */
class AccountDeletionCancelRaceIT extends IntegrationTestBase {

  @Autowired private AccountDeletionService deletionService;
  @Autowired private UserRepository userRepository;
  @Autowired private PlatformTransactionManager transactionManager;

  @Test
  void cancelamentoConfirmadoEntreALeituraEATravaImpedeOApagamento() throws Exception {
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    TestUser ana = users.registerAndLogin("ana@example.com");
    TestUser carla = users.registerAndLogin("carla@example.com");
    createFinancialData(ana);
    createFinancialData(carla);
    requestDeletion(ana);
    requestDeletion(carla);
    clock.advance(Duration.ofDays(30).plusHours(1));
    TestUser bia = users.registerAndLogin("bia@example.com");
    createFinancialData(bia);
    requestDeletion(bia);

    ExecutorService pool = Executors.newSingleThreadExecutor();
    try {
      Future<Integer> job =
          new TransactionTemplate(transactionManager)
              .execute(
                  tx -> {
                    userRepository.findForUpdate(ana.id()).orElseThrow();
                    Future<Integer> running = pool.submit(deletionService::deleteExpired);
                    // A rotina já leu as vencidas e está parada na trava da Ana.
                    await()
                        .atMost(Duration.ofSeconds(15))
                        .until(
                            () ->
                                jdbc.queryForObject(
                                        "SELECT count(*) FROM pg_locks"
                                            + " WHERE locktype = 'transactionid' AND NOT granted",
                                        Long.class)
                                    == 1L);
                    deletionService.cancel(ana.email(), TestUsers.PASSWORD, "127.0.0.1");
                    return running;
                  });

      assertThat(job.get(20, TimeUnit.SECONDS)).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }

    assertThat(count("users", "id", carla.id())).isZero();
    assertThat(count("users", "id", ana.id())).isEqualTo(1);
    assertThat(count("accounts", "user_id", ana.id())).isEqualTo(2);
    assertThat(count("account_transfers", "user_id", ana.id())).isEqualTo(1);
    assertThat(ledgerStatus(ana.id())).isEqualTo("CANCELED");
    assertThat(count("users", "id", bia.id())).isEqualTo(1);
    assertThat(count("accounts", "user_id", bia.id())).isEqualTo(2);
    assertThat(count("account_transfers", "user_id", bia.id())).isEqualTo(1);
    assertThat(ledgerStatus(bia.id())).isEqualTo("SCHEDULED");
    assertThat(
            jdbc.queryForList(
                "SELECT target_user_id FROM audit_log WHERE action = 'ACCOUNT_ERASED'", Long.class))
        .containsExactly(carla.id());
  }

  private void createFinancialData(TestUser user) throws Exception {
    TestApi api = new TestApi(mockMvc, objectMapper);
    api.transfer(
        user, api.checking(user, "Itaú"), api.cash(user, "Carteira"), "10.00", "2026-11-10");
  }

  private void requestDeletion(TestUser user) throws Exception {
    mockMvc
        .perform(
            post("/auth/account-deletion")
                .header(HttpHeaders.AUTHORIZATION, user.bearer())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("password", TestUsers.PASSWORD))))
        .andExpect(status().isAccepted());
  }

  private long count(String table, String column, long id) {
    return jdbc.queryForObject(
        "SELECT count(*) FROM " + table + " WHERE " + column + " = ?", Long.class, id);
  }

  private String ledgerStatus(long userId) {
    return jdbc.queryForObject(
        "SELECT status FROM account_deletion_requests WHERE user_id = ?", String.class, userId);
  }
}
