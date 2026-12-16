package com.jvtech.gefinc.admin.deletion;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.auth.AccountDeletionJob;
import com.jvtech.gefinc.common.mail.DeliveryMode;
import com.jvtech.gefinc.common.mail.MailKind;
import com.jvtech.gefinc.common.mail.MailService;
import com.jvtech.gefinc.common.mail.OutgoingMail;
import com.jvtech.gefinc.support.AdminSeed.SeededUser;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Corrida entre o cancelamento de uma exclusão administrativa e as rotas que só atualizam o estado
 * do aviso (reenvio e descarte): o pedido lido antes do cancelamento não pode voltar a SCHEDULED.
 */
class DeletionNoticeCancelRaceIT extends IntegrationTestBase {

  @Autowired private AccountDeletionJob job;
  @Autowired private PlatformTransactionManager transactionManager;
  @MockitoSpyBean private MailService mailService;

  private final ExecutorService pool = Executors.newSingleThreadExecutor();
  private TestUsers testUsers;
  private TestUser admin;

  @BeforeEach
  void setUp() throws Exception {
    testUsers = new TestUsers(mockMvc, objectMapper);
    SeededUser row = seed.createAdmin("adm-corrida@teste.com");
    String token = testUsers.login(row.email(), TestUsers.PASSWORD).get("accessToken").asText();
    admin = new TestUser(row.id(), row.email(), token);
  }

  @AfterEach
  void shutdown() {
    pool.shutdownNow();
  }

  @Test
  void cancelamentoDuranteOEnvioDoReenvioPermaneceCancelado() throws Exception {
    TestUser alvo = testUsers.registerAndLogin("alvo-reenvio@teste.com");
    long pendingId = scheduleDeletionWithFailedNotice(alvo);

    doAnswer(
            invocation -> {
              OutgoingMail mail = invocation.getArgument(0);
              if (mail.kind() == MailKind.DELETION_NOTICE) {
                // O reenvio já leu o pedido; o cancelamento confirma enquanto o e-mail sai.
                pool.submit(
                        () -> {
                          cancelDeletion(alvo);
                          return null;
                        })
                    .get(20, TimeUnit.SECONDS);
              }
              return invocation.callRealMethod();
            })
        .when(mailService)
        .send(any(OutgoingMail.class), any(DeliveryMode.class));

    mockMvc
        .perform(
            post("/admin/communications/pending/" + pendingId + "/resend")
                .header(HttpHeaders.AUTHORIZATION, admin.bearer()))
        .andExpect(status().isOk());

    assertCanceledAndKept(alvo, "SENT");
  }

  @Test
  void cancelamentoConfirmadoDuranteODescartePermaneceCancelado() throws Exception {
    TestUser alvo = testUsers.registerAndLogin("alvo-descarte-corrida@teste.com");
    long pendingId = scheduleDeletionWithFailedNotice(alvo);

    Future<?> discard =
        new TransactionTemplate(transactionManager)
            .execute(
                tx -> {
                  jdbc.queryForList(
                      "SELECT id FROM pending_communications WHERE id = ? FOR UPDATE", pendingId);
                  Future<?> running =
                      pool.submit(
                          () -> {
                            mockMvc
                                .perform(
                                    post("/admin/communications/pending/" + pendingId + "/discard")
                                        .header(HttpHeaders.AUTHORIZATION, admin.bearer()))
                                .andExpect(status().isNoContent());
                            return null;
                          });
                  // O descarte já leu o pedido e está parado na gravação da comunicação.
                  await()
                      .atMost(Duration.ofSeconds(15))
                      .until(
                          () ->
                              jdbc.queryForObject(
                                      "SELECT count(*) FROM pg_locks"
                                          + " WHERE locktype = 'transactionid' AND NOT granted",
                                      Long.class)
                                  == 1L);
                  ExecutorService canceller = Executors.newSingleThreadExecutor();
                  try {
                    canceller
                        .submit(
                            () -> {
                              cancelDeletion(alvo);
                              return null;
                            })
                        .get(20, TimeUnit.SECONDS);
                  } catch (Exception e) {
                    throw new IllegalStateException(e);
                  } finally {
                    canceller.shutdownNow();
                  }
                  return running;
                });
    discard.get(20, TimeUnit.SECONDS);

    assertCanceledAndKept(alvo, "DISCARDED");
  }

  private long scheduleDeletionWithFailedNotice(TestUser alvo) throws Exception {
    long reasonId =
        jdbc.queryForObject(
            "SELECT id FROM deletion_reasons WHERE active = true LIMIT 1", Long.class);
    GREEN_MAIL.stop(); // Simula SMTP indisponível
    try {
      mockMvc
          .perform(
              post("/admin/users/" + alvo.id() + "/deletion")
                  .header(HttpHeaders.AUTHORIZATION, admin.bearer())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(
                      objectMapper.writeValueAsString(
                          Map.of(
                              "reasonId",
                              reasonId,
                              "justification",
                              "Exclusão com aviso pendente",
                              "mode",
                              "GRACE",
                              "days",
                              10,
                              "confirmEmail",
                              alvo.email(),
                              "password",
                              TestUsers.PASSWORD))))
          .andExpect(status().isOk());
    } finally {
      GREEN_MAIL.start();
    }
    return jdbc.queryForObject(
        "SELECT id FROM pending_communications WHERE user_id = ? AND state = 'PENDING'",
        Long.class,
        alvo.id());
  }

  private void cancelDeletion(TestUser alvo) throws Exception {
    mockMvc
        .perform(
            delete("/admin/users/" + alvo.id() + "/deletion")
                .header(HttpHeaders.AUTHORIZATION, admin.bearer()))
        .andExpect(status().is2xxSuccessful());
  }

  private void assertCanceledAndKept(TestUser alvo, String noticeState) {
    Map<String, Object> request = request(alvo);
    assertThat(request)
        .containsEntry("status", "CANCELED")
        .containsEntry("canceled_by", admin.id());
    assertThat(request.get("canceled_at")).isNotNull();
    assertThat(request).containsEntry("notice_state", noticeState);

    clock.advance(Duration.ofDays(11));
    job.run();

    assertThat(
            jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Long.class, alvo.id()))
        .isEqualTo(1);
    assertThat(request(alvo)).containsEntry("status", "CANCELED");
  }

  private Map<String, Object> request(TestUser alvo) {
    return jdbc.queryForMap(
        "SELECT status, canceled_at, canceled_by, notice_state FROM account_deletion_requests"
            + " WHERE user_id = ?",
        alvo.id());
  }
}
