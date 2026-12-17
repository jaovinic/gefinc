package com.jvtech.gefinc.report;

import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.Locale;

/** Moeda em pt-BR para o PDF. */
final class ReportMoney {

  private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");

  private ReportMoney() {}

  static String format(BigDecimal value) {
    // DecimalFormat não é seguro entre threads: uma instância por chamada.
    DecimalFormat number = new DecimalFormat("#,##0.00", DecimalFormatSymbols.getInstance(PT_BR));
    return (value.signum() < 0 ? "-R$ " : "R$ ") + number.format(value.abs());
  }
}
