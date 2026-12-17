package com.jvtech.gefinc.report;

import static com.jvtech.gefinc.support.ContractAssertions.responseMatchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.util.List;
import java.util.concurrent.Semaphore;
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
        .andExpect(header().string(HttpHeaders.RETRY_AFTER, "61"))
        .andExpect(responseMatchesContract());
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
          .andExpect(header().exists(HttpHeaders.RETRY_AFTER));
    }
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
  void comAsTresVagasDeCsvOcupadasOsTresEndpointsRespondem429() throws Exception {
    csvSlots.acquire(3);
    try {
      for (String url : CSV_URLS) {
        call(bruno, url)
            .andExpect(status().isTooManyRequests())
            .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
            .andExpect(responseMatchesContract());
      }
    } finally {
      csvSlots.release(3);
    }
    for (String url : CSV_URLS) {
      call(bruno, url).andExpect(status().isOk());
    }
    assertThat(csvSlots.availablePermits()).isEqualTo(3);
  }

  @Test
  void vagaDeCsvVoltaQuandoAExportacaoFalha() throws Exception {
    ReportScenario s = ReportScenario.create(mockMvc, objectMapper, ana).populate();
    jdbc.update(
        "INSERT INTO transactions (user_id, group_id, account_id, category_id, installment_number,"
            + " amount, due_date, reference_month, status)"
            + " SELECT user_id, group_id, account_id, category_id, 1 + n, amount, due_date,"
            + " reference_month, status FROM transactions,"
            + " generate_series(1, 20000) n WHERE amount = 80.00");

    call(s.user, "/reports/transactions.csv").andExpect(status().isBadRequest());
    call(s.user, "/reports/categories.csv").andExpect(status().isBadRequest());

    assertThat(csvSlots.availablePermits()).isEqualTo(3);
  }

  @Test
  void comAsDuasVagasDePdfOcupadasResponde429() throws Exception {
    pdfSlots.acquire(2);
    try {
      call(ana, PDF)
          .andExpect(status().isTooManyRequests())
          .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
          .andExpect(responseMatchesContract());
    } finally {
      pdfSlots.release(2);
    }
    call(ana, PDF).andExpect(status().isOk());
  }
}
