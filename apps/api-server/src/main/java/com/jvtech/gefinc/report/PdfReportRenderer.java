package com.jvtech.gefinc.report;

import com.jvtech.gefinc.report.PdfReport.Column;
import com.jvtech.gefinc.report.PdfReport.Figure;
import com.jvtech.gefinc.report.PdfReport.Row;
import com.jvtech.gefinc.report.PdfReport.Section;
import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Objects;
import org.openpdf.text.Document;
import org.openpdf.text.Element;
import org.openpdf.text.Font;
import org.openpdf.text.PageSize;
import org.openpdf.text.Paragraph;
import org.openpdf.text.Phrase;
import org.openpdf.text.Rectangle;
import org.openpdf.text.pdf.BaseFont;
import org.openpdf.text.pdf.ColumnText;
import org.openpdf.text.pdf.PdfPCell;
import org.openpdf.text.pdf.PdfPTable;
import org.openpdf.text.pdf.PdfPageEventHelper;
import org.openpdf.text.pdf.PdfWriter;
import org.springframework.stereotype.Component;

/**
 * Desenha o relatório em A4, tema claro, inteiramente em memória. As fontes vão embutidas no
 * documento, sem depender das fontes do sistema no contêiner.
 */
@Component
class PdfReportRenderer {

  private static final Color BRAND = new Color(0x04, 0x69, 0x4B);
  private static final Color INK = new Color(0x0F, 0x17, 0x2A);
  private static final Color MUTED = new Color(0x47, 0x55, 0x69);
  private static final Color LINE = new Color(0xD5, 0xDC, 0xE8);
  private static final Color HEADER_FILL = new Color(0xEE, 0xF2, 0xF7);

  private final BaseFont regular = load("DejaVuSans.ttf");
  private final BaseFont bold = load("DejaVuSans-Bold.ttf");

  byte[] render(PdfReport report) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    Document document = new Document(PageSize.A4, 36, 36, 40, 48);
    PdfWriter writer = PdfWriter.getInstance(document, out);
    writer.setPageEvent(new Footer());
    document.open();
    document.add(paragraph("GEFINC", font(bold, 11, BRAND), 0));
    document.add(paragraph(report.title(), font(bold, 18, INK), 4));
    document.add(paragraph(report.period(), font(regular, 11, INK), 2));
    for (String line : report.context()) {
      document.add(paragraph(line, font(regular, 9, MUTED), 0));
    }
    if (report.notice() != null) {
      document.add(paragraph(report.notice(), font(bold, 9, BRAND), 6));
    }
    document.add(figures(report));
    for (Section section : report.sections()) {
      Paragraph title = paragraph(section.title(), font(bold, 12, BRAND), 14);
      title.setSpacingAfter(4);
      document.add(title);
      if (section.rows().isEmpty()) {
        document.add(paragraph(section.emptyMessage(), font(regular, 9, MUTED), 0));
      } else {
        document.add(table(section));
      }
    }
    document.close();
    return out.toByteArray();
  }

  private PdfPTable figures(PdfReport report) {
    PdfPTable table = new PdfPTable(new float[] {3, 2});
    table.setWidthPercentage(60);
    table.setHorizontalAlignment(Element.ALIGN_LEFT);
    table.setSpacingBefore(10);
    for (Figure figure : report.figures()) {
      table.addCell(cell(figure.label(), font(regular, 10, MUTED), false));
      table.addCell(cell(figure.value(), font(bold, 10, INK), true));
    }
    return table;
  }

  private PdfPTable table(Section section) {
    float[] widths = new float[section.columns().size()];
    for (int i = 0; i < widths.length; i++) {
      widths[i] = section.columns().get(i).width();
    }
    PdfPTable table = new PdfPTable(widths);
    table.setWidthPercentage(100);
    // O cabeçalho se repete a cada página.
    table.setHeaderRows(1);
    for (Column column : section.columns()) {
      PdfPCell header = cell(column.header(), font(bold, 8, INK), column.numeric());
      header.setBackgroundColor(HEADER_FILL);
      table.addCell(header);
    }
    for (Row row : section.rows()) {
      Font font = font(regular, 8, row.detail() ? MUTED : INK);
      for (int i = 0; i < widths.length; i++) {
        table.addCell(cell(row.cells().get(i), font, section.columns().get(i).numeric()));
      }
    }
    return table;
  }

  private static PdfPCell cell(String text, Font font, boolean numeric) {
    PdfPCell cell = new PdfPCell(new Phrase(text, font));
    cell.setBorder(Rectangle.BOTTOM);
    cell.setBorderColor(LINE);
    cell.setPadding(3);
    cell.setPaddingBottom(5);
    cell.setHorizontalAlignment(numeric ? Element.ALIGN_RIGHT : Element.ALIGN_LEFT);
    cell.setNoWrap(numeric);
    return cell;
  }

  private static Paragraph paragraph(String text, Font font, float spacingBefore) {
    Paragraph paragraph = new Paragraph(text, font);
    paragraph.setSpacingBefore(spacingBefore);
    return paragraph;
  }

  private static Font font(BaseFont base, float size, Color color) {
    return new Font(base, size, Font.NORMAL, color);
  }

  private static BaseFont load(String file) {
    try (InputStream in = PdfReportRenderer.class.getResourceAsStream("/fonts/" + file)) {
      byte[] bytes = Objects.requireNonNull(in, file).readAllBytes();
      return BaseFont.createFont(file, BaseFont.IDENTITY_H, BaseFont.EMBEDDED, true, bytes, null);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private final class Footer extends PdfPageEventHelper {
    @Override
    public void onEndPage(PdfWriter writer, Document document) {
      ColumnText.showTextAligned(
          writer.getDirectContent(),
          Element.ALIGN_RIGHT,
          new Phrase("Página " + writer.getPageNumber(), font(regular, 8, MUTED)),
          document.right(),
          document.bottom() - 18,
          0);
    }
  }
}
