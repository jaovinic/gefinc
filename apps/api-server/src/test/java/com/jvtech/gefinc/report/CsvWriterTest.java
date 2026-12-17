package com.jvtech.gefinc.report;

import static com.jvtech.gefinc.report.CsvWriter.date;
import static com.jvtech.gefinc.report.CsvWriter.decimal;
import static com.jvtech.gefinc.report.CsvWriter.integer;
import static com.jvtech.gefinc.report.CsvWriter.money;
import static com.jvtech.gefinc.report.CsvWriter.text;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.arguments;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

class CsvWriterTest {

  private static String body(CsvWriter writer) {
    String full = new String(writer.toBytes(), StandardCharsets.UTF_8);
    assertThat(full).startsWith("\uFEFF");
    return full.substring(1);
  }

  private static String single(CsvWriter.Cell cell) {
    return body(new CsvWriter(CsvDelimiter.SEMICOLON).row(cell));
  }

  @Test
  void comecaComBomUtf8ETerminaCadaLinhaComCrlfSemLinhaSep() {
    byte[] bytes =
        new CsvWriter(CsvDelimiter.SEMICOLON).row(text("Ação")).row(text("Crédito")).toBytes();

    assertThat(bytes).startsWith((byte) 0xEF, (byte) 0xBB, (byte) 0xBF);
    assertThat(new String(bytes, StandardCharsets.UTF_8))
        .isEqualTo("\uFEFF\"Ação\"\r\n\"Crédito\"\r\n")
        .doesNotContain("sep=");
  }

  @ParameterizedTest
  @ValueSource(strings = {"=1+1", "+55", "-2", "@cmd", "\tx", "\rx", "\nx", "＝1", "＋1", "－1", "＠a"})
  void neutralizaTextoQueComecariaUmaFormula(String dangerous) {
    assertThat(single(text(dangerous))).isEqualTo("\"'" + dangerous + "\"\r\n");
  }

  @ParameterizedTest
  @ValueSource(strings = {"  =HYPERLINK(1)", " +1", "\u00A0@SUM(A1)", "   -1"})
  void neutralizaFormulaPrecedidaDeEspacos(String dangerous) {
    assertThat(single(text(dangerous))).isEqualTo("\"'" + dangerous + "\"\r\n");
  }

  @ParameterizedTest
  @ValueSource(strings = {"Mercado", "a=b", "1-2", "Pão & café", " x", ""})
  void naoAlteraTextoInofensivo(String safe) {
    assertThat(single(text(safe))).isEqualTo("\"" + safe + "\"\r\n");
  }

  @ParameterizedTest
  @CsvSource(
      delimiter = '|',
      quoteCharacter = '~',
      value = {
        "Feira, -10% | Feira,' -10%",
        "a;=1+1 | a;'=1+1",
        "a,+55 | a,'+55",
        "a;@SUM(A1) | a;'@SUM(A1)",
        "a;＝1 | a;'＝1",
        "a,＋1 | a,'＋1",
        "a;－1 | a;'－1",
        "a,＠x | a,'＠x",
        "a;\u00A0 =1 | a;'\u00A0 =1",
        "=a;=b,=c | '=a;'=b,'=c",
        "a;;=1 | a;;'=1"
      })
  void neutralizaFormulaDepoisDeSeparadorNoMeioDoTexto(String dangerous, String expected) {
    assertThat(single(text(dangerous))).isEqualTo("\"" + expected + "\"\r\n");
  }

  @ParameterizedTest
  @ValueSource(strings = {"a;\tx", "a,\rx", "a; \nx"})
  void neutralizaControleDepoisDeSeparador(String dangerous) {
    String expected = dangerous.substring(0, 2) + "'" + dangerous.substring(2);
    assertThat(single(text(dangerous))).isEqualTo("\"" + expected + "\"\r\n");
  }

  @ParameterizedTest
  @ValueSource(strings = {"a, b", "a;b=c", "Pão, café; leite", "R$ 1.000,00", "fim;", "fim, "})
  void naoAlteraTextoComSeparadorSemFormulaEmSeguida(String safe) {
    assertThat(single(text(safe))).isEqualTo("\"" + safe + "\"\r\n");
  }

  private static String quoted(String content) {
    return "\"" + content.replace("\"", "\"\"") + "\"\r\n";
  }

  static Stream<Arguments> formulasDepoisDeQuebraDeLinhaTabulacaoOuAspas() {
    return Stream.of(
        arguments("abc\n=HYPERLINK(\"x\")", "abc\n'=HYPERLINK(\"x\")"),
        arguments("abc\r=1", "abc\r'=1"),
        arguments("abc\r\n=1", "abc\r\n'=1"),
        arguments("a\t=1", "a\t'=1"),
        arguments("a\"=1", "a\"'=1"),
        arguments("a;\"=1", "a;\"'=1"),
        arguments("a,\"\"=1", "a,\"\"'=1"),
        arguments("\"=1", "\"'=1"),
        arguments("a\n \u00A0+1", "a\n' \u00A0+1"),
        arguments("a\" @x", "a\"' @x"),
        arguments("a\n＝1", "a\n'＝1"),
        arguments("a\t＋1", "a\t'＋1"),
        arguments("a\"－1", "a\"'－1"),
        arguments("a\r＠x", "a\r'＠x"),
        arguments("lista:\n- um\n- dois", "lista:\n'- um\n'- dois"));
  }

  @ParameterizedTest
  @MethodSource("formulasDepoisDeQuebraDeLinhaTabulacaoOuAspas")
  void neutralizaFormulaDepoisDeQuebraDeLinhaTabulacaoOuAspas(String dangerous, String expected) {
    assertThat(single(text(dangerous))).isEqualTo(quoted(expected));
  }

  static Stream<Arguments> sinaisPrecedidosDeVariasFronteiras() {
    return Stream.of(
        arguments("\t=1", "\t'=1"),
        arguments("\n=1", "\n'=1"),
        arguments("\r\n=1", "\r\n'=1"),
        arguments(" \t =1", " \t' =1"),
        arguments("a;\t=1", "a;\t'=1"),
        arguments("a,\r\n=1", "a,\r\n'=1"),
        arguments("\t\"=1", "\t\"'=1"),
        arguments("\n;=1", "\n;'=1"));
  }

  @ParameterizedTest
  @MethodSource("sinaisPrecedidosDeVariasFronteiras")
  void usaUmSoApostrofoJuntoDoSinal(String dangerous, String expected) {
    assertThat(single(text(dangerous))).isEqualTo(quoted(expected));
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "linha um\nlinha dois",
        "linha um\r\nlinha dois",
        "linha um\r\n\r\nlinha dois",
        "a\n\tb",
        "a\tb",
        "Tela 27\" Dell",
        "a\"\tx",
        "fim\n",
        "fim\"",
        "a\n x=1",
        "a\n'=1"
      })
  void naoAlteraTextoComQuebraTabulacaoOuAspasSemFormulaEmSeguida(String safe) {
    assertThat(single(text(safe))).isEqualTo(quoted(safe));
  }

  @Test
  void aspasDobradasPeloEscapeNaoEscondemOSinal() {
    assertThat(single(text(";\"=1"))).isEqualTo("\";\"\"'=1\"\r\n");
  }

  @Test
  void neutralizarTextoNaoMexeEmNumeroNegativoDaMesmaLinha() {
    String out =
        body(
            new CsvWriter(CsvDelimiter.COMMA)
                .row(
                    text("a,-1"),
                    money(new BigDecimal("-10")),
                    decimal(new BigDecimal("-2.5")),
                    integer(-3L)));

    assertThat(out).isEqualTo("\"a,'-1\",-10.00,-2.5,-3\r\n");
  }

  @Test
  void dobraAspasEPreservaQuebraDeLinhaESeparadorDentroDoCampo() {
    assertThat(single(text("Diz \"oi\"; tchau, até\nlogo")))
        .isEqualTo("\"Diz \"\"oi\"\"; tchau, até\nlogo\"\r\n");
  }

  @Test
  void pontoEVirgulaUsaVirgulaDecimalSemMilharEDataBrasileira() {
    String out =
        body(
            new CsvWriter(CsvDelimiter.SEMICOLON)
                .row(
                    money(new BigDecimal("-1234567.5")),
                    date(LocalDate.of(2026, 3, 9)),
                    integer(3L),
                    decimal(new BigDecimal("12.5"))));

    assertThat(out).isEqualTo("-1234567,50;09/03/2026;3;12,5\r\n");
  }

  @Test
  void virgulaUsaPontoDecimalEDataIso() {
    String out =
        body(
            new CsvWriter(CsvDelimiter.COMMA)
                .row(money(new BigDecimal("-150")), date(LocalDate.of(2026, 3, 9)), text("a,b")));

    assertThat(out).isEqualTo("-150.00,2026-03-09,\"a,b\"\r\n");
  }

  @Test
  void celulasNaoImprimemOConteudoDoUsuarioEmLogs() {
    assertThat(CsvWriter.text("Consulta médica").toString()).doesNotContain("Consulta");
    assertThat(CsvWriter.money(new java.math.BigDecimal("1234.56")).toString())
        .doesNotContain("1234");
  }

  @Test
  void valorAusenteViraCampoVazio() {
    String out =
        body(
            new CsvWriter(CsvDelimiter.SEMICOLON)
                .row(text(null), money(null), date(null), integer(null), decimal(null)));

    assertThat(out).isEqualTo(";;;;\r\n");
  }

  @Test
  void delimitadorDesconhecidoEhRecusado() {
    assertThat(CsvDelimiter.parse(null)).isEqualTo(CsvDelimiter.SEMICOLON);
    assertThat(CsvDelimiter.parse("semicolon")).isEqualTo(CsvDelimiter.SEMICOLON);
    assertThat(CsvDelimiter.parse("comma")).isEqualTo(CsvDelimiter.COMMA);
    org.assertj.core.api.Assertions.assertThatThrownBy(() -> CsvDelimiter.parse("tab"))
        .isInstanceOf(com.jvtech.gefinc.common.error.ApiException.class);
  }
}
