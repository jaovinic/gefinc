package com.jvtech.gefinc.report;

import java.util.List;

/** Conteúdo já formatado do relatório: o desenho não conhece banco nem regra de cálculo. */
record PdfReport(
    String title,
    String period,
    List<String> context,
    String notice,
    List<Figure> figures,
    List<Section> sections) {

  record Figure(String label, String value) {
    @Override
    public String toString() {
      return "Figure[REDACTED]";
    }
  }

  /** Coluna de tabela; {@code width} é o peso relativo e {@code numeric} alinha à direita. */
  record Column(String header, float width, boolean numeric) {}

  /** Linha de tabela; {@code detail} marca a fatia de um lançamento dividido. */
  record Row(List<String> cells, boolean detail) {
    static Row of(String... cells) {
      return new Row(List.of(cells), false);
    }

    static Row detail(String... cells) {
      return new Row(List.of(cells), true);
    }

    @Override
    public String toString() {
      return "Row[REDACTED]";
    }
  }

  record Section(String title, List<Column> columns, List<Row> rows, String emptyMessage) {
    @Override
    public String toString() {
      return "Section[REDACTED]";
    }
  }

  @Override
  public String toString() {
    return "PdfReport[REDACTED]";
  }
}
