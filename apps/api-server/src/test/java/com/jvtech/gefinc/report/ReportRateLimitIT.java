package com.jvtech.gefinc.report;

import static com.jvtech.gefinc.support.ContractAssertions.responseMatchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.sql.Connection;
import java.sql.Statement;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.servlet.ResultActions;

class ReportRateLimitIT extends IntegrationTestBase {

  private static final String PDF = "/reports/summary.pdf?month=2026-11";
  private static final List<String> CSV_URLS =
      List.of("/reports/transactions.csv", "/reports/categories.csv", "/reports/transfers.csv");
  private static final String BUSY_DETAIL =
      "O servidor está ocupado gerando outras exportações. Tente novamente em alguns segundos.";

  @Autowired private DataSource dataSource;

  @Autowired
  @Qualifier("reportPdfSlots")
  private Semaphore pdfSlots;

  @Autowired
  @Qualifier("reportCsvSlots")
  private Semaphore csvSlots;

  private TestApi api;
  private TestUser ana;
  private TestUser bruno;

  @BeforeEach
  void init() throws Exception {
    api = new TestApi(mockMvc, objectMapper);
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    ana = users.registerAndLogin("ana@example.com");
    bruno = users.registerAndLogin("bruno@example.com");
  }

  private ResultActions call(TestUser user, String url) throws Exception {
    return api.call(user, HttpMethod.GET, url, null);
  }

  @Test
  void sextoPdfNoMinutoResponde429ComRetryAfterSemAfetarOutroUsuario() throws Exception {
    for (int i = 0; i < 5; i++) {
      call(ana, PDF).andExpect(status().isOk());
    }

    call(ana, PDF)
        .andExpect(status().isTooManyRequests())
        .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"))
        .andExpect(header().string(HttpHeaders.RETRY_AFTER, "61"))
        .andExpect(responseMatchesContract());
    assertThat(pdfSlots.availablePermits()).isEqualTo(2);
    call(bruno, PDF).andExpect(status().isOk());

    clock.set(clock.instant().plusSeconds(61));
    call(ana, PDF).andExpect(status().isOk());
  }

  @Test
  void vigesimoPrimeiroCsvNoMinutoResponde429SomandoOsTresEndpoints() throws Exception {
    for (int i = 0; i < 20; i++) {
      call(ana, CSV_URLS.get(i % 3)).andExpect(status().isOk());
    }

    for (String url : CSV_URLS) {
      call(ana, url)
          .andExpect(status().isTooManyRequests())
          .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"))
          .andExpect(header().exists(HttpHeaders.RETRY_AFTER));
    }
    assertThat(csvSlots.availablePermits()).isEqualTo(3);
  }

  @Test
  void parametrosInvalidosNaoGastamCota() throws Exception {
    for (int i = 0; i < 30; i++) {
      call(ana, "/reports/summary.pdf").andExpect(status().isBadRequest());
      call(ana, "/reports/transactions.csv?delimiter=x").andExpect(status().isBadRequest());
      call(ana, "/reports/categories.csv?dateFrom=2026-12-02&dateTo=2026-12-01")
          .andExpect(status().isBadRequest());
    }

    call(ana, PDF).andExpect(status().isOk());
    call(ana, "/reports/transactions.csv").andExpect(status().isOk());
  }

  @Test
  void comAsTresVagasDeCsvOcupadasRespondeServidorOcupadoSemGastarCota() throws Exception {
    csvSlots.acquire(3);
    try {
      for (int i = 0; i < 25; i++) {
        call(bruno, CSV_URLS.get(i % 3))
            .andExpect(status().isTooManyRequests())
            .andExpect(jsonPath("$.code").value("EXPORT_BUSY"))
            .andExpect(jsonPath("$.detail").value(BUSY_DETAIL))
            .andExpect(header().string(HttpHeaders.RETRY_AFTER, "5"))
            .andExpect(responseMatchesContract());
      }
    } finally {
      csvSlots.release(3);
    }
    for (int i = 0; i < 20; i++) {
      call(bruno, CSV_URLS.get(i % 3)).andExpect(status().isOk());
    }
    assertThat(csvSlots.availablePermits()).isEqualTo(3);
  }

  @Test
  void vagaDeCsvVoltaQuandoAExportacaoFalha() throws Exception {
    ReportScenario s = ReportScenario.create(mockMvc, objectMapper, ana).populate();
    repeatTransaction(20000);

    call(s.user, "/reports/transactions.csv").andExpect(status().isBadRequest());
    call(s.user, "/reports/categories.csv").andExpect(status().isBadRequest());

    assertThat(csvSlots.availablePermits()).isEqualTo(3);
    call(s.user, "/reports/transfers.csv").andExpect(status().isOk());
  }

  @Test
  void vagaEUsuarioDePdfVoltamQuandoAGeracaoFalha() throws Exception {
    ReportScenario.create(mockMvc, objectMapper, ana).populate();
    repeatTransaction(5000);

    call(ana, "/reports/summary.pdf?year=2026").andExpect(status().isBadRequest());

    assertThat(pdfSlots.availablePermits()).isEqualTo(2);
    call(ana, "/reports/summary.pdf?month=2020-01").andExpect(status().isOk());
  }

  /** Multiplica o lançamento de R$ 80,00 do cenário para passar dos limites de linhas. */
  private void repeatTransaction(int copies) {
    jdbc.update(
        "INSERT INTO transactions (user_id, group_id, account_id, category_id, installment_number,"
            + " amount, due_date, reference_month, status)"
            + " SELECT user_id, group_id, account_id, category_id, 1 + n, amount, due_date,"
            + " reference_month, status FROM transactions,"
            + " generate_series(1, ?) n WHERE amount = 80.00",
        copies);
  }

  @Test
  void comAsDuasVagasDePdfOcupadasRespondeServidorOcupadoSemGastarCota() throws Exception {
    pdfSlots.acquire(2);
    try {
      for (int i = 0; i < 25; i++) {
        call(ana, PDF)
            .andExpect(status().isTooManyRequests())
            .andExpect(jsonPath("$.code").value("EXPORT_BUSY"))
            .andExpect(jsonPath("$.detail").value(BUSY_DETAIL))
            .andExpect(header().string(HttpHeaders.RETRY_AFTER, "5"))
            .andExpect(responseMatchesContract());
      }
    } finally {
      pdfSlots.release(2);
    }
    for (int i = 0; i < 5; i++) {
      call(ana, PDF).andExpect(status().isOk());
    }
    assertThat(pdfSlots.availablePermits()).isEqualTo(2);
  }

  @Test
  void comCsvEmAndamentoOMesmoUsuarioNaoIniciaOutraExportacao() throws Exception {
    whileExporting(
        "/reports/transactions.csv",
        () -> {
          // Transferências primeiro: não leem lançamentos, então falham rápido sem a recusa.
          for (int i = 0; i < 25; i++) {
            expectInProgress(call(ana, "/reports/transfers.csv"));
          }
          expectInProgress(call(ana, "/reports/transactions.csv"));
          expectInProgress(call(ana, "/reports/categories.csv"));
          expectInProgress(call(ana, PDF));
          call(bruno, "/reports/transfers.csv").andExpect(status().isOk());
        });

    // As recusas não gastaram cota: restam as 19 da primeira e todas as de PDF.
    for (int i = 0; i < 19; i++) {
      call(ana, CSV_URLS.get(i % 3)).andExpect(status().isOk());
    }
    for (int i = 0; i < 5; i++) {
      call(ana, PDF).andExpect(status().isOk());
    }
    assertThat(csvSlots.availablePermits()).isEqualTo(3);
    assertThat(pdfSlots.availablePermits()).isEqualTo(2);
  }

  @Test
  void comPdfEmAndamentoOMesmoUsuarioNaoIniciaCsv() throws Exception {
    whileExporting(PDF, () -> expectInProgress(call(ana, "/reports/transfers.csv")));

    call(ana, "/reports/transfers.csv").andExpect(status().isOk());
    assertThat(pdfSlots.availablePermits()).isEqualTo(2);
  }

  private void expectInProgress(ResultActions response) throws Exception {
    response
        .andExpect(status().isTooManyRequests())
        .andExpect(jsonPath("$.code").value("EXPORT_IN_PROGRESS"))
        .andExpect(
            jsonPath("$.detail")
                .value(
                    "Você já tem uma exportação em andamento. Aguarde ela terminar e tente"
                        + " novamente."))
        .andExpect(header().string(HttpHeaders.RETRY_AFTER, "5"))
        .andExpect(responseMatchesContract());
  }

  @FunctionalInterface
  private interface Checks {
    void run() throws Exception;
  }

  /**
   * Mantém uma exportação da ana parada no banco (tabela {@code transactions} travada por outra
   * conexão) enquanto as verificações rodam; ao liberar, ela precisa terminar com sucesso.
   */
  private void whileExporting(String url, Checks checks) throws Exception {
    ExecutorService pool = Executors.newSingleThreadExecutor();
    try (Connection blocker = dataSource.getConnection()) {
      blocker.setAutoCommit(false);
      Future<Integer> first;
      try {
        try (Statement lock = blocker.createStatement()) {
          lock.execute("LOCK TABLE transactions IN ACCESS EXCLUSIVE MODE");
        }
        first = pool.submit(() -> call(ana, url).andReturn().getResponse().getStatus());
        awaitBlockedOnLock();
        checks.run();
      } finally {
        blocker.rollback();
      }
      assertThat(first.get(30, TimeUnit.SECONDS)).isEqualTo(200);
    } finally {
      pool.shutdownNow();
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
                    > 0);
  }
}
