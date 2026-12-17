package com.jvtech.gefinc.report;

import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import java.time.format.DateTimeFormatter;

/** Formato regional do CSV: o separador de campos define também o decimal e a data. */
enum CsvDelimiter {
  SEMICOLON("semicolon", ';', ',', "dd/MM/yyyy"),
  COMMA("comma", ',', '.', "yyyy-MM-dd");

  private final String param;
  private final char separator;
  private final char decimalMark;
  private final DateTimeFormatter date;

  CsvDelimiter(String param, char separator, char decimalMark, String datePattern) {
    this.param = param;
    this.separator = separator;
    this.decimalMark = decimalMark;
    this.date = DateTimeFormatter.ofPattern(datePattern);
  }

  /** Valor do parâmetro {@code delimiter}; ausente vale o padrão pt-BR. */
  static CsvDelimiter parse(String value) {
    if (value == null) {
      return SEMICOLON;
    }
    for (CsvDelimiter delimiter : values()) {
      if (delimiter.param.equals(value)) {
        return delimiter;
      }
    }
    throw new ApiException(ErrorCode.BAD_REQUEST, "Separador de CSV inválido.");
  }

  char separator() {
    return separator;
  }

  char decimalMark() {
    return decimalMark;
  }

  DateTimeFormatter date() {
    return date;
  }
}
