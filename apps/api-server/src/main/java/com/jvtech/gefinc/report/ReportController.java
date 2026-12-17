package com.jvtech.gefinc.report;

import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.common.error.ApiException;
import com.jvtech.gefinc.common.error.ErrorCode;
import com.jvtech.gefinc.common.error.TooManyRequestsException;
import com.jvtech.gefinc.common.ratelimit.PerKeyRateLimiter;
import com.jvtech.gefinc.common.security.CurrentUser;
import com.jvtech.gefinc.tag.TagService;
import com.jvtech.gefinc.transaction.RecurrenceType;
import com.jvtech.gefinc.transaction.TransactionFilter;
import com.jvtech.gefinc.transaction.TransactionStatus;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.function.LongFunction;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Exportações do próprio usuário, geradas sob demanda e devolvidas da memória, sem arquivo no
 * servidor. Os parâmetros são validados antes de consumir a cota.
 */
@RestController
@RequestMapping("/reports")
class ReportController {

  private static final MediaType CSV = MediaType.parseMediaType("text/csv;charset=UTF-8");
  private static final String CSV_LIMIT_MESSAGE =
      "Muitas exportações seguidas. Aguarde um instante e tente novamente.";
  private static final String PDF_LIMIT_MESSAGE =
      "Muitos relatórios seguidos. Aguarde um instante e tente novamente.";
  private static final String BUSY_MESSAGE =
      "O servidor está ocupado gerando outras exportações. Tente novamente em alguns segundos.";
  private static final String IN_PROGRESS_MESSAGE =
      "Você já tem uma exportação em andamento. Aguarde ela terminar e tente novamente.";
  private static final int BUSY_RETRY_SECONDS = 5;
  private static final int MIN_YEAR = 1900;
  private static final int MAX_YEAR = 2200;

  private final ReportDataService data;
  private final PdfReportRenderer renderer;
  private final PerKeyRateLimiter csvLimiter;
  private final PerKeyRateLimiter pdfLimiter;
  private final Semaphore csvSlots;
  private final Semaphore pdfSlots;
  private final Clock clock;

  /** Usuários com exportação em andamento (CSV e PDF juntos). Em memória: instância única. */
  private final Set<Long> exporting = ConcurrentHashMap.newKeySet();

  ReportController(
      ReportDataService data,
      PdfReportRenderer renderer,
      @Qualifier("reportCsvLimiter") PerKeyRateLimiter csvLimiter,
      @Qualifier("reportPdfLimiter") PerKeyRateLimiter pdfLimiter,
      @Qualifier("reportCsvSlots") Semaphore csvSlots,
      @Qualifier("reportPdfSlots") Semaphore pdfSlots,
      Clock clock) {
    this.data = data;
    this.renderer = renderer;
    this.csvLimiter = csvLimiter;
    this.pdfLimiter = pdfLimiter;
    this.csvSlots = csvSlots;
    this.pdfSlots = pdfSlots;
    this.clock = clock;
  }

  @GetMapping("/transactions.csv")
  ResponseEntity<byte[]> transactions(
      @RequestParam(required = false) YearMonth month,
      @RequestParam(required = false) Long accountId,
      @RequestParam(required = false) Long categoryId,
      @RequestParam(required = false) CategoryType kind,
      @RequestParam(required = false) RecurrenceType recurrenceType,
      @RequestParam(required = false) TransactionStatus status,
      @RequestParam(required = false) HolderType holderType,
      @RequestParam(required = false) LocalDate dateFrom,
      @RequestParam(required = false) LocalDate dateTo,
      @RequestParam(required = false) List<Long> tagIds,
      @RequestParam(required = false) String q,
      @RequestParam(required = false) String delimiter) {
    TransactionFilter filter =
        new TransactionFilter(
                month,
                accountId,
                categoryId,
                kind,
                recurrenceType,
                status,
                holderType,
                dateFrom,
                dateTo,
                tagIds,
                q)
            .validated();
    CsvDelimiter format = CsvDelimiter.parse(delimiter);
    return export("lancamentos", userId -> data.transactionsCsv(userId, filter, format));
  }

  @GetMapping("/categories.csv")
  ResponseEntity<byte[]> categories(
      @RequestParam(required = false) YearMonth month,
      @RequestParam(required = false) Long accountId,
      @RequestParam(required = false) Long categoryId,
      @RequestParam(required = false) CategoryType kind,
      @RequestParam(required = false) RecurrenceType recurrenceType,
      @RequestParam(required = false) TransactionStatus status,
      @RequestParam(required = false) HolderType holderType,
      @RequestParam(required = false) LocalDate dateFrom,
      @RequestParam(required = false) LocalDate dateTo,
      @RequestParam(required = false) List<Long> tagIds,
      @RequestParam(required = false) String q,
      @RequestParam(required = false) String delimiter) {
    TransactionFilter filter =
        new TransactionFilter(
                month,
                accountId,
                categoryId,
                kind,
                recurrenceType,
                status,
                holderType,
                dateFrom,
                dateTo,
                tagIds,
                q)
            .validated();
    CsvDelimiter format = CsvDelimiter.parse(delimiter);
    return export("categorias", userId -> data.categoriesCsv(userId, filter, format));
  }

  @GetMapping("/transfers.csv")
  ResponseEntity<byte[]> transfers(
      @RequestParam(required = false) YearMonth month,
      @RequestParam(required = false) LocalDate dateFrom,
      @RequestParam(required = false) LocalDate dateTo,
      @RequestParam(required = false) Long accountId,
      @RequestParam(required = false) HolderType holderType,
      @RequestParam(required = false) String delimiter) {
    if (dateFrom != null && dateTo != null && dateFrom.isAfter(dateTo)) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "A data inicial não pode ser após a final.");
    }
    requireYear(month == null ? null : month.getYear());
    CsvDelimiter format = CsvDelimiter.parse(delimiter);
    return export(
        "transferencias",
        userId ->
            data.transfersCsv(userId, month, dateFrom, dateTo, accountId, holderType, format));
  }

  @GetMapping("/summary.pdf")
  ResponseEntity<byte[]> summary(
      @RequestParam(required = false) YearMonth month,
      @RequestParam(required = false) Integer year,
      @RequestParam(required = false) HolderType holderType,
      @RequestParam(required = false) Long accountId,
      @RequestParam(required = false) Long categoryId,
      @RequestParam(required = false) List<Long> tagIds) {
    if ((month == null) == (year == null)) {
      throw new ApiException(ErrorCode.BAD_REQUEST, "Informe o mês ou o ano do relatório.");
    }
    requireYear(month == null ? year : Integer.valueOf(month.getYear()));
    var request =
        new ReportDataService.SummaryRequest(
            month,
            year,
            holderType,
            accountId,
            categoryId,
            TagService.sanitizeFilterTagIds(tagIds));
    // A coleta usa uma transação curta; o desenho acontece fora dela, sem prender conexão.
    byte[] pdf =
        generate(
            pdfSlots,
            pdfLimiter,
            PDF_LIMIT_MESSAGE,
            userId -> renderer.render(data.summary(userId, request)));
    String period = month != null ? month.toString() : year.toString();
    return file("gefinc-relatorio-" + period + ".pdf", MediaType.APPLICATION_PDF, pdf);
  }

  private ResponseEntity<byte[]> export(String name, LongFunction<byte[]> generator) {
    return csv(name, generate(csvSlots, csvLimiter, CSV_LIMIT_MESSAGE, generator));
  }

  /**
   * Uma exportação por usuário, vaga no servidor e cota, nesta ordem: quem é recusado antes da cota
   * não a consome. Usuário e vaga ficam ocupados enquanto o arquivo é montado.
   */
  private byte[] generate(
      Semaphore slots,
      PerKeyRateLimiter limiter,
      String limitMessage,
      LongFunction<byte[]> generator) {
    long userId = CurrentUser.id();
    if (!exporting.add(userId)) {
      throw new TooManyRequestsException(
          ErrorCode.EXPORT_IN_PROGRESS, IN_PROGRESS_MESSAGE, BUSY_RETRY_SECONDS);
    }
    try {
      if (!slots.tryAcquire()) {
        throw new TooManyRequestsException(ErrorCode.EXPORT_BUSY, BUSY_MESSAGE, BUSY_RETRY_SECONDS);
      }
      try {
        limiter.acquire(Long.toString(userId), limitMessage);
        return generator.apply(userId);
      } finally {
        slots.release();
      }
    } finally {
      exporting.remove(userId);
    }
  }

  private static void requireYear(Integer year) {
    if (year != null && (year < MIN_YEAR || year > MAX_YEAR)) {
      throw new ApiException(
          ErrorCode.BAD_REQUEST, "O ano deve estar entre " + MIN_YEAR + " e " + MAX_YEAR + ".");
    }
  }

  private ResponseEntity<byte[]> csv(String name, byte[] body) {
    return file("gefinc-" + name + "-" + LocalDate.now(clock) + ".csv", CSV, body);
  }

  /** O nome do arquivo só é montado com valores do servidor ou já convertidos para data. */
  private static ResponseEntity<byte[]> file(String name, MediaType type, byte[] body) {
    return ResponseEntity.ok()
        .contentType(type)
        .cacheControl(CacheControl.noStore())
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.attachment().filename(name).build().toString())
        .body(body);
  }
}
