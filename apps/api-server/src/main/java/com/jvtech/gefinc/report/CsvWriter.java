package com.jvtech.gefinc.report;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;

/**
 * CSV em memória: UTF-8 com BOM (o Excel reconhece os acentos), fim de linha CRLF e textos sempre
 * entre aspas. Só o texto livre é protegido contra fórmula de planilha; números e datas são gerados
 * pelo servidor e continuam numéricos.
 */
final class CsvWriter {

  /** Sinais que fazem a planilha interpretar o campo como fórmula. */
  private static final String FORMULA_SIGNS = "=+-@＝＋－＠";

  private static final String CONTROLS = "\t\r\n";

  /** Depois destes, um arquivo aberto com o separador errado pode começar outra célula. */
  private static final String BOUNDARIES = ";,\"" + CONTROLS;

  private static final byte[] BOM = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};

  sealed interface Cell {}

  private record TextCell(String value) implements Cell {
    /** Sem dados do usuário em logs: o conteúdo nunca é impresso (FR-003). */
    @Override
    public String toString() {
      return "TextCell[REDACTED]";
    }
  }

  private record DecimalCell(BigDecimal value) implements Cell {
    @Override
    public String toString() {
      return "DecimalCell[REDACTED]";
    }
  }

  private record DateCell(LocalDate value) implements Cell {}

  private record IntegerCell(Long value) implements Cell {}

  static Cell text(String value) {
    return new TextCell(value);
  }

  /** Valor monetário, sempre com duas casas. */
  static Cell money(BigDecimal value) {
    return new DecimalCell(value == null ? null : value.setScale(2));
  }

  /** Número com as casas que já tem. */
  static Cell decimal(BigDecimal value) {
    return new DecimalCell(value);
  }

  static Cell date(LocalDate value) {
    return new DateCell(value);
  }

  static Cell integer(Long value) {
    return new IntegerCell(value);
  }

  private final CsvDelimiter delimiter;
  private final StringBuilder out = new StringBuilder();

  CsvWriter(CsvDelimiter delimiter) {
    this.delimiter = delimiter;
  }

  CsvWriter row(Cell... cells) {
    for (int i = 0; i < cells.length; i++) {
      if (i > 0) {
        out.append(delimiter.separator());
      }
      append(cells[i]);
    }
    out.append("\r\n");
    return this;
  }

  byte[] toBytes() {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream(out.length() + BOM.length);
    bytes.writeBytes(BOM);
    bytes.writeBytes(out.toString().getBytes(StandardCharsets.UTF_8));
    return bytes.toByteArray();
  }

  private void append(Cell cell) {
    switch (cell) {
      case TextCell(String value) -> {
        if (value != null) {
          out.append('"').append(neutralize(value).replace("\"", "\"\"")).append('"');
        }
      }
      case DecimalCell(BigDecimal value) -> {
        if (value != null) {
          out.append(value.toPlainString().replace('.', delimiter.decimalMark()));
        }
      }
      case DateCell(LocalDate value) -> {
        if (value != null) {
          out.append(delimiter.date().format(value));
        }
      }
      case IntegerCell(Long value) -> {
        if (value != null) {
          out.append(value.longValue());
        }
      }
    }
  }

  /**
   * Prefixa {@code '} antes de todo sinal de fórmula, direto ou depois de espaços, no início do
   * texto ou depois de uma fronteira: {@code ;}, {@code ,}, aspas, tabulação ou quebra de linha.
   */
  private static String neutralize(String value) {
    StringBuilder safe = new StringBuilder(value.length() + 1);
    for (int i = 0; i < value.length(); i++) {
      if (needsApostrophe(value, i)) {
        safe.append('\'');
      }
      safe.append(value.charAt(i));
    }
    return safe.toString();
  }

  private static boolean needsApostrophe(String value, int at) {
    if (at > 0 && BOUNDARIES.indexOf(value.charAt(at - 1)) < 0) {
      return false;
    }
    int first = skip(value, at, "");
    if (first == value.length()) {
      return false;
    }
    if (FORMULA_SIGNS.indexOf(value.charAt(first)) >= 0) {
      return true;
    }
    // Tabulação ou quebra de linha abrindo o texto, ou o trecho após ; e , também é arriscada,
    // salvo se um sinal logo adiante já for receber o apóstrofo.
    boolean opensCell = at == 0 || ";,".indexOf(value.charAt(at - 1)) >= 0;
    if (!opensCell || CONTROLS.indexOf(value.charAt(first)) < 0) {
      return false;
    }
    int next = skip(value, first, BOUNDARIES);
    return next == value.length() || FORMULA_SIGNS.indexOf(value.charAt(next)) < 0;
  }

  /** Primeira posição a partir de {@code from} que não é espaço nem um dos caracteres dados. */
  private static int skip(String value, int from, String also) {
    int i = from;
    while (i < value.length()
        && (Character.isSpaceChar(value.charAt(i)) || also.indexOf(value.charAt(i)) >= 0)) {
      i++;
    }
    return i;
  }
}
