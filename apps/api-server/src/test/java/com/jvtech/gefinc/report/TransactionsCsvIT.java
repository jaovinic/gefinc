package com.jvtech.gefinc.report;

import static com.jvtech.gefinc.support.ContractAssertions.matchesContract;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.support.IntegrationTestBase;
import com.jvtech.gefinc.support.TestUsers;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import com.jvtech.gefinc.transaction.TransactionFilter;
import com.jvtech.gefinc.transaction.TransactionService;
import com.jvtech.gefinc.transfer.TransferService;
import jakarta.persistence.EntityManagerFactory;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;

class TransactionsCsvIT extends IntegrationTestBase {

  private static final String HEADER =
      "\"ID\";\"Vencimento\";\"Pagamento\";\"Natureza\";\"Descrição\";\"Categoria\";\"Conta\";"
          + "\"Titular\";\"Tipo\";\"Parcela\";\"Total de parcelas\";\"Status\";"
          + "\"Quitado pela fatura\";\"Tags\";\"Observação\";\"Item do rateio\";\"Valor\";"
          + "\"Valor com sinal\"";

  @Autowired private TransactionService transactionService;
  @Autowired private TransferService transferService;
  @Autowired private EntityManagerFactory entityManagerFactory;

  private TestUser ana;
  private ReportScenario s;

  @BeforeEach
  void init() throws Exception {
    ana = new TestUsers(mockMvc, objectMapper).registerAndLogin("ana@example.com");
    s = ReportScenario.create(mockMvc, objectMapper, ana).populate();
  }

  @Test
  void exportaComBomCabecalhoAcentosEHeadersDeDownload() throws Exception {
    var response =
        s.api
            .call(ana, HttpMethod.GET, "/reports/transactions.csv?month=2026-11", null)
            .andExpect(status().isOk())
            .andExpect(
                header()
                    .string(
                        HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"gefinc-lancamentos-2026-11-10.csv\""))
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
            .andExpect(matchesContract())
            .andReturn()
            .getResponse();

    assertThat(response.getContentType()).isEqualTo("text/csv;charset=UTF-8");
    byte[] csv = response.getContentAsByteArray();
    assertThat(csv).startsWith((byte) 0xEF, (byte) 0xBB, (byte) 0xBF);
    assertThat(ReportScenario.lines(csv).get(0)).isEqualTo(HEADER);
    assertThat(new String(csv, StandardCharsets.UTF_8))
        .contains("\"Feira de maçãs\"", "\"Alimentação\"", "\"Itaú\"");
  }

  @Test
  void lancamentoDivididoSaiEmUmaLinhaPorFatiaEFiltroDeCategoriaTrazSoAFatia() throws Exception {
    List<List<String>> all =
        ReportScenario.rows(s.download("/reports/transactions.csv?month=2026-11"), ';').stream()
            .filter(r -> r.get(4).equals("Supermercado"))
            .toList();

    assertThat(all).hasSize(2);
    assertThat(all.get(0).subList(1, 18))
        .containsExactly(
            "20/11/2026",
            "",
            "Despesa",
            "Supermercado",
            "Alimentação",
            "Itaú",
            "PF",
            "Variável",
            "",
            "",
            "Pendente",
            "Não",
            "Viagem",
            "Compra do mês",
            "Hortifruti",
            "40,00",
            "-40,00");
    assertThat(all.get(1).get(5)).isEqualTo("Compras");
    assertThat(all.get(1).get(16)).isEqualTo("110,00");

    List<List<String>> onlyFood =
        ReportScenario.rows(
            s.download("/reports/transactions.csv?month=2026-11&categoryId=" + s.food), ';');
    assertThat(onlyFood).extracting(r -> r.get(5)).containsOnly("Alimentação");
    assertThat(onlyFood).extracting(r -> r.get(16)).containsExactly("40,00", "80,00");
  }

  @Test
  void parcelaSaiEmDuasColunasComOValorDaOcorrencia() throws Exception {
    List<String> row =
        ReportScenario.rows(s.download("/reports/transactions.csv?month=2026-11"), ';').stream()
            .filter(r -> r.get(4).equals("Notebook"))
            .findFirst()
            .orElseThrow();

    assertThat(row.get(8)).isEqualTo("Parcelado");
    assertThat(row.get(9)).isEqualTo("1");
    assertThat(row.get(10)).isEqualTo("4");
    assertThat(row.get(16)).isEqualTo("33,59");
    assertThat(row).doesNotContain("1/4");
  }

  @Test
  void receitaTemSinalPositivoEDelimitadorVirgulaUsaPontoEDataIso() throws Exception {
    byte[] csv = s.download("/reports/transactions.csv?month=2026-11&delimiter=comma&q=Salário");

    List<String> row = ReportScenario.rows(csv, ',').get(0);
    assertThat(row.get(1)).isEqualTo("2026-11-05");
    assertThat(row.get(3)).isEqualTo("Receita");
    assertThat(row.get(16)).isEqualTo("5000.00");
    assertThat(row.get(17)).isEqualTo("5000.00");
  }

  @Test
  void cadaFiltroTrazOMesmoConjuntoNaMesmaOrdemDaListagem() throws Exception {
    List<String> filters =
        List.of(
            "",
            "month=2026-11",
            "dateFrom=2026-11-05&dateTo=2026-11-20",
            "month=2026-11&dateFrom=2026-11-17",
            "accountId=" + s.pj,
            "categoryId=" + s.health,
            "kind=INCOME",
            "recurrenceType=INSTALLMENT",
            "status=PAID",
            "holderType=PF",
            "holderType=PJ",
            "tagIds=" + s.tag,
            "q=sup",
            "holderType=PF&status=PENDING&month=2026-11");

    for (String filter : filters) {
      List<String> expected = new ArrayList<>();
      for (JsonNode item : s.api.get(ana, "/transactions?size=200&" + filter).get("content")) {
        expected.add(item.get("id").asText());
      }
      List<String> actual =
          ReportScenario.rows(s.download("/reports/transactions.csv?" + filter), ';').stream()
              .map(r -> r.get(0))
              .distinct()
              .toList();
      // Com categoryId a listagem também inclui o rateio que tem a categoria em uma fatia.
      assertThat(actual).as(filter).containsExactlyElementsOf(expected);
    }
  }

  @Test
  void neutralizaFormulaNaDescricaoNaObservacaoENaNotaDoRateioPreservandoNegativos()
      throws Exception {
    var body =
        s.api.variableBody(
            "=HYPERLINK(\"http://x\")", "10.00", s.pf, s.food, "2026-11-10", "2026-11-28");
    body.put("notes", "@SUM(A1:A2)");
    body.put(
        "splits",
        List.of(
            java.util.Map.of("categoryId", s.food, "amount", "6.00", "note", "+cmd"),
            java.util.Map.of("categoryId", s.shopping, "amount", "4.00", "note", "-2+3")));
    s.api.createGroup(ana, body);

    String text =
        new String(
            s.download("/reports/transactions.csv?month=2026-11&q=HYPERLINK"),
            StandardCharsets.UTF_8);

    assertThat(text)
        .contains("\"'=HYPERLINK(\"\"http://x\"\")\"", "\"'@SUM(A1:A2)\"")
        .contains("\"'+cmd\";6,00;-6,00", "\"'-2+3\";4,00;-4,00");
  }

  @Test
  void parametrosInvalidosRespondem400() throws Exception {
    for (String query :
        List.of(
            "dateFrom=2026-11-20&dateTo=2026-11-01",
            "q=" + "a".repeat(121),
            "tagIds=1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21",
            "delimiter=tab",
            "month=abc")) {
      for (String path : List.of("transactions.csv", "categories.csv")) {
        s.api
            .call(ana, HttpMethod.GET, "/reports/" + path + "?" + query, null)
            .andExpect(status().isBadRequest());
      }
    }
    s.api
        .call(
            ana,
            HttpMethod.GET,
            "/reports/transfers.csv?dateFrom=2026-11-20&dateTo=2026-11-01",
            null)
        .andExpect(status().isBadRequest());
  }

  @Test
  void acimaDoLimiteDeLinhasRecusaEmVezDeTruncar() {
    long userId =
        jdbc.queryForObject("SELECT id FROM users WHERE email = 'ana@example.com'", Long.class);
    TransactionFilter filter = TransactionFilter.none();

    int total = transactionService.export(userId, filter, 1000).size();

    assertThat(transactionService.export(userId, filter, total)).hasSize(total);
    assertThatThrownBy(() -> transactionService.export(userId, filter, total - 1))
        .isInstanceOf(ApiException.class)
        .hasMessageContaining("Refine");
  }

  @Test
  void recusaPorExcessoContaAsLinhasSemCarregarNenhuma() {
    long userId =
        jdbc.queryForObject("SELECT id FROM users WHERE email = 'ana@example.com'", Long.class);
    Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
    statistics.setStatisticsEnabled(true);
    try {
      statistics.clear();
      assertThatThrownBy(
              () -> transactionService.export(userId, TransactionFilter.none(), 1 /* há várias */))
          .isInstanceOf(ApiException.class)
          .hasMessageContaining("Refine");
      assertThat(loaded(statistics, "com.jvtech.gefinc.transaction.Transaction")).isZero();

      statistics.clear();
      assertThatThrownBy(() -> transferService.export(userId, null, null, null, 1 /* há duas */))
          .isInstanceOf(ApiException.class)
          .hasMessageContaining("Refine");
      assertThat(loaded(statistics, "com.jvtech.gefinc.transfer.AccountTransfer")).isZero();
    } finally {
      statistics.setStatisticsEnabled(false);
    }
    assertThat(transferService.export(userId, null, null, null, 2)).hasSize(2);
  }

  @Test
  void acimaDe20000TransferenciasRecusaEFiltroDeMesContinuaExportando() throws Exception {
    long userId =
        jdbc.queryForObject("SELECT id FROM users WHERE email = 'ana@example.com'", Long.class);
    jdbc.update(
        "INSERT INTO account_transfers"
            + " (user_id, from_account_id, to_account_id, amount, transfer_date)"
            + " SELECT ?, ?, ?, 1.00, DATE '2026-09-01' FROM generate_series(1, 20001)",
        userId,
        s.pf,
        s.pj);

    s.api
        .call(ana, HttpMethod.GET, "/reports/transfers.csv", null)
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.code").value("BAD_REQUEST"))
        .andExpect(jsonPath("$.detail", containsString("20000 transferências")))
        .andExpect(matchesContract());
    s.api
        .call(ana, HttpMethod.GET, "/reports/transfers.csv?month=2026-11", null)
        .andExpect(status().isOk());
  }

  private static long loaded(Statistics statistics, String entity) {
    return statistics.getEntityStatistics(entity).getLoadCount();
  }

  @Test
  void resumoPorCategoriaSomaRateioSemDuplicar() throws Exception {
    byte[] csv = s.download("/reports/categories.csv?month=2026-11");

    assertThat(ReportScenario.lines(csv).get(0))
        .isEqualTo("\"Natureza\";\"Categoria\";\"Valor\";\"Quantidade\";\"Percentual\"");
    assertThat(ReportScenario.rows(csv, ';'))
        .contains(
            List.of("Despesa", "Alimentação", "120,00", "2", "9,8"),
            List.of("Despesa", "Compras", "143,59", "2", "11,7"),
            List.of("Despesa", "Saúde", "960,00", "2", "78,5"),
            List.of("Receita", "Salário", "13000,00", "2", "100,0"));
    s.api
        .call(ana, HttpMethod.GET, "/reports/categories.csv?month=2026-11", null)
        .andExpect(matchesContract())
        .andExpect(
            header()
                .string(
                    HttpHeaders.CONTENT_DISPOSITION,
                    "attachment; filename=\"gefinc-categorias-2026-11-10.csv\""));
  }

  @Test
  void transferenciasSaemComContasTitularesEMarcaDeAgendada() throws Exception {
    byte[] csv = s.download("/reports/transfers.csv");

    assertThat(ReportScenario.lines(csv).get(0))
        .isEqualTo(
            "\"ID\";\"Data\";\"Origem\";\"Titular da origem\";\"Destino\";\"Titular do destino\";"
                + "\"Descrição\";\"Agendada\";\"Valor\"");
    assertThat(ReportScenario.rows(csv, ';'))
        .extracting(r -> r.subList(1, 9))
        .containsExactly(
            List.of("30/11/2026", "Itaú", "PF", "Conta Jurídica", "PJ", "", "Sim", "100,00"),
            List.of(
                "08/11/2026", "Conta Jurídica", "PJ", "Itaú", "PF", "Pró-labore", "Não", "500,00"));
    s.api
        .call(ana, HttpMethod.GET, "/reports/transfers.csv", null)
        .andExpect(matchesContract())
        .andExpect(
            header()
                .string(
                    HttpHeaders.CONTENT_DISPOSITION,
                    "attachment; filename=\"gefinc-transferencias-2026-11-10.csv\""));
  }

  @Test
  void transferenciasRespeitamPeriodoContaETitular() throws Exception {
    long cash = s.api.cash(ana, "Carteira");
    s.api.transfer(ana, s.pf, cash, "25.00", "2026-10-15");

    assertThat(ReportScenario.rows(s.download("/reports/transfers.csv?month=2026-10"), ';'))
        .hasSize(1);
    assertThat(
            ReportScenario.rows(
                s.download("/reports/transfers.csv?month=2026-11&dateTo=2026-11-10"), ';'))
        .hasSize(1);
    assertThat(
            ReportScenario.lines(
                s.download("/reports/transfers.csv?month=2026-11&dateFrom=2026-12-01")))
        .hasSize(1);
    assertThat(ReportScenario.rows(s.download("/reports/transfers.csv?accountId=" + cash), ';'))
        .hasSize(1);
    // PF é origem ou destino das três; PJ, só das duas entre Itaú e Conta Jurídica.
    assertThat(ReportScenario.rows(s.download("/reports/transfers.csv?holderType=PF"), ';'))
        .hasSize(3);
    assertThat(ReportScenario.rows(s.download("/reports/transfers.csv?holderType=PJ"), ';'))
        .hasSize(2);
  }

  @Test
  void navegadorDeOutraOrigemConsegueLerONomeDoArquivo() throws Exception {
    mockMvc
        .perform(
            get("/reports/transactions.csv")
                .header(HttpHeaders.AUTHORIZATION, ana.bearer())
                .header(HttpHeaders.ORIGIN, "https://localhost"))
        .andExpect(status().isOk())
        .andExpect(
            header()
                .string(
                    HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS,
                    org.hamcrest.Matchers.containsString("Content-Disposition")));
  }
}
