package com.jvtech.gefinc.report;

import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jvtech.gefinc.support.TestApi;
import com.jvtech.gefinc.support.TestUsers.TestUser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.parser.PdfTextExtractor;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Cenário de novembro de 2026 (hoje é 10/11) com conta PF, conta PJ, cartão, rateio, parcelas,
 * pagamento de fatura, pendências e transferências.
 */
final class ReportScenario {

  final TestApi api;
  final TestUser user;
  long pf;
  long pj;
  long card;
  long food;
  long shopping;
  long health;
  long salary;
  long tag;

  private ReportScenario(TestApi api, TestUser user) {
    this.api = api;
    this.user = user;
  }

  static ReportScenario create(MockMvc mockMvc, ObjectMapper mapper, TestUser user)
      throws Exception {
    ReportScenario s = new ReportScenario(new TestApi(mockMvc, mapper), user);
    s.pf = s.api.checking(user, "Itaú", "PF");
    s.pj = s.api.checking(user, "Conta Jurídica", "PJ");
    s.card = s.api.cardOn(user, "Nubank", 10, 17, s.pf).get("id").asLong();
    s.food = s.api.category(user, "Alimentação");
    s.shopping = s.api.category(user, "Compras");
    s.health = s.api.category(user, "Saúde");
    s.salary = s.api.category(user, "Salário");
    s.tag =
        s.api
            .json(
                s.api
                    .call(
                        user,
                        HttpMethod.POST,
                        "/tags",
                        Map.of("name", "Viagem", "colorHex", "#3B82F6"))
                    .andExpect(status().isCreated()))
            .get("id")
            .asLong();
    return s;
  }

  ReportScenario populate() throws Exception {
    Map<String, Object> feira =
        api.variableBody("Feira de maçãs", "80.00", pf, food, "2026-11-05", "2026-11-05");
    api.createGroup(user, feira);

    Map<String, Object> market =
        api.variableBody("Supermercado", "150.00", pf, food, "2026-11-08", "2026-11-20");
    market.put("notes", "Compra do mês");
    market.put("tagIds", List.of(tag));
    market.put(
        "splits",
        List.of(
            Map.of("categoryId", food, "amount", "40.00", "note", "Hortifruti"),
            Map.of("categoryId", shopping, "amount", "110.00", "note", "Limpeza")));
    api.createGroup(user, market);

    Map<String, Object> notebook =
        api.groupBody("INSTALLMENT", "Notebook", "134.30", card, shopping, "2026-10-20", null);
    notebook.put("totalInstallments", 4);
    api.createGroup(user, notebook);
    api.createGroup(user, api.variableBody("Cinema", "60.00", card, health, "2026-10-25", null));
    api.payInvoice(user, card, "2026-11", "20.00", "2026-11-09").andExpect(status().isCreated());

    api.createGroup(
        user, api.variableBody("Salário PF", "5000.00", pf, salary, "2026-11-05", "2026-11-05"));
    api.createGroup(
        user, api.variableBody("Serviço PJ", "8000.00", pj, salary, "2026-11-25", "2026-11-25"));

    Map<String, Object> tax =
        api.variableBody("Imposto", "900.00", pj, health, "2026-11-02", "2026-11-02");
    tax.put("payNow", true);
    api.createGroup(user, tax);

    Map<String, Object> draw = api.transferBody(pj, pf, "500.00", "2026-11-08");
    draw.put("description", "Pró-labore");
    api.call(user, HttpMethod.POST, "/transfers", draw).andExpect(status().isCreated());
    api.transfer(user, pf, pj, "100.00", "2026-11-30");
    return this;
  }

  /** Linhas do CSV (sem BOM e sem a linha final vazia). Os campos do cenário não quebram linha. */
  static List<String> lines(byte[] csv) {
    String text = new String(csv, StandardCharsets.UTF_8).substring(1);
    return List.of(text.split("\r\n"));
  }

  /** Campos de cada linha de dados (sem o cabeçalho), sem as aspas. */
  static List<List<String>> rows(byte[] csv, char delimiter) {
    List<List<String>> rows = new ArrayList<>();
    for (String line : lines(csv).subList(1, lines(csv).size())) {
      List<String> fields = new ArrayList<>();
      StringBuilder field = new StringBuilder();
      boolean quoted = false;
      for (int i = 0; i < line.length(); i++) {
        char c = line.charAt(i);
        if (c == '"') {
          if (quoted && i + 1 < line.length() && line.charAt(i + 1) == '"') {
            field.append('"');
            i++;
          } else {
            quoted = !quoted;
          }
        } else if (c == delimiter && !quoted) {
          fields.add(field.toString());
          field.setLength(0);
        } else {
          field.append(c);
        }
      }
      fields.add(field.toString());
      rows.add(fields);
    }
    return rows;
  }

  /** Texto de todas as páginas, com os espaços colapsados. */
  static String pdfText(byte[] pdf) throws IOException {
    PdfReader reader = new PdfReader(pdf);
    PdfTextExtractor extractor = new PdfTextExtractor(reader);
    StringBuilder text = new StringBuilder();
    for (int page = 1; page <= reader.getNumberOfPages(); page++) {
      text.append(extractor.getTextFromPage(page)).append(' ');
    }
    reader.close();
    return text.toString().replace('\u00A0', ' ').replaceAll("\\s+", " ");
  }

  static int pdfPages(byte[] pdf) throws IOException {
    PdfReader reader = new PdfReader(pdf);
    int pages = reader.getNumberOfPages();
    reader.close();
    return pages;
  }

  byte[] download(String url) throws Exception {
    return api.call(user, HttpMethod.GET, url, null)
        .andExpect(status().isOk())
        .andReturn()
        .getResponse()
        .getContentAsByteArray();
  }
}
