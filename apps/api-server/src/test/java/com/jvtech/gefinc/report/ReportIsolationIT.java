package com.jvtech.gefinc.report;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

class ReportIsolationIT extends IntegrationTestBase {

  private ReportScenario ana;
  private ReportScenario bruno;

  @BeforeEach
  void init() throws Exception {
    TestUsers users = new TestUsers(mockMvc, objectMapper);
    TestUser first = users.registerAndLogin("ana@example.com");
    TestUser second = users.registerAndLogin("bruno@example.com");
    ana = ReportScenario.create(mockMvc, objectMapper, first).populate();
    bruno = ReportScenario.create(mockMvc, objectMapper, second);
  }

  private List<String> foreignFilters() {
    return List.of("", "accountId=" + ana.pf, "categoryId=" + ana.food, "tagIds=" + ana.tag);
  }

  @Test
  void outroUsuarioNaoExportaNadaMesmoInformandoIdsAlheios() throws Exception {
    for (String filter : foreignFilters()) {
      assertThat(ReportScenario.lines(bruno.download("/reports/transactions.csv?" + filter)))
          .as(filter)
          .hasSize(1);
      assertThat(ReportScenario.lines(bruno.download("/reports/categories.csv?" + filter)))
          .as(filter)
          .hasSize(1);
      String pdf =
          ReportScenario.pdfText(bruno.download("/reports/summary.pdf?month=2026-11&" + filter));
      assertThat(pdf)
          .as(filter)
          .containsIgnoringWhitespaces("Nenhum lançamento no período.")
          .doesNotContain("Feira de maçãs", "Supermercado", "Pró-labore", "Viagem", "5.000,00");
      // O limite é por minuto: avança o relógio para o próximo filtro.
      clock.set(clock.instant().plusSeconds(61));
    }
    for (String filter : List.of("", "accountId=" + ana.pf)) {
      assertThat(ReportScenario.lines(bruno.download("/reports/transfers.csv?" + filter)))
          .as(filter)
          .hasSize(1);
    }
    assertThat(new String(bruno.download("/reports/transfers.csv"), StandardCharsets.UTF_8))
        .doesNotContain("Pró-labore");
  }

  @Test
  void semTokenResponde401NosQuatroEndpoints() throws Exception {
    for (String url :
        List.of(
            "/reports/transactions.csv",
            "/reports/categories.csv",
            "/reports/transfers.csv",
            "/reports/summary.pdf?month=2026-11")) {
      mockMvc.perform(get(url)).andExpect(status().isUnauthorized());
    }
    ana.api
        .call(ana.user, HttpMethod.GET, "/reports/summary.pdf?month=2026-11", null)
        .andExpect(matchesContract());
  }
}
