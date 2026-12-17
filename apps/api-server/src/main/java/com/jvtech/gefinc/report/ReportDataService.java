package com.jvtech.gefinc.report;

import static com.jvtech.gefinc.report.CsvWriter.date;
import static com.jvtech.gefinc.report.CsvWriter.decimal;
import static com.jvtech.gefinc.report.CsvWriter.integer;
import static com.jvtech.gefinc.report.CsvWriter.money;
import static com.jvtech.gefinc.report.CsvWriter.text;

import com.jvtech.gefinc.account.Account;
import com.jvtech.gefinc.account.AccountHolderResolver;
import com.jvtech.gefinc.account.AccountRepository;
import com.jvtech.gefinc.account.HolderType;
import com.jvtech.gefinc.category.Category;
import com.jvtech.gefinc.category.CategoryRepository;
import com.jvtech.gefinc.category.CategoryType;
import com.jvtech.gefinc.dashboard.BalanceService;
import com.jvtech.gefinc.dashboard.DashboardService;
import com.jvtech.gefinc.invoice.InvoiceDtos.MonthTotals;
import com.jvtech.gefinc.invoice.InvoiceService;
import com.jvtech.gefinc.report.PdfReport.Column;
import com.jvtech.gefinc.report.PdfReport.Figure;
import com.jvtech.gefinc.report.PdfReport.Row;
import com.jvtech.gefinc.report.PdfReport.Section;
import com.jvtech.gefinc.report.ReportAggregator.Line;
import com.jvtech.gefinc.report.ReportAggregator.Slice;
import com.jvtech.gefinc.tag.TagDtos.TagResponse;
import com.jvtech.gefinc.tag.TagService;
import com.jvtech.gefinc.transaction.RecurrenceType;
import com.jvtech.gefinc.transaction.TransactionDtos.TransactionResponse;
import com.jvtech.gefinc.transaction.TransactionFilter;
import com.jvtech.gefinc.transaction.TransactionService;
import com.jvtech.gefinc.transaction.TransactionStatus;
import com.jvtech.gefinc.transfer.TransferDtos.TransferResponse;
import com.jvtech.gefinc.transfer.TransferService;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.Month;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Coleta os dados das exportações, sempre pelo usuário do token. As transações não são somente
 * leitura porque a consulta liquida antes as receitas vencidas, como a lista e o Dashboard.
 */
@Service
class ReportDataService {

  static final int MAX_CSV_ROWS = 20_000;
  static final int MAX_PDF_ROWS = 5_000;

  private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");
  private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd/MM/yyyy");
  private static final String EMPTY = "Nenhum lançamento no período.";
  private static final String UNKNOWN = "-";
  private static final String FILTERED_NOTICE =
      "Recorte filtrado: saldo consolidado, faturas de cartão e, com categoria ou tags,"
          + " transferências não respondem a estes filtros e ficam de fora. Os valores seguem a"
          + " situação de cada lançamento, sem descontar pagamentos parciais de fatura.";

  /** Pedido do PDF já validado: exatamente um entre mês e ano. */
  record SummaryRequest(
      YearMonth month,
      Integer year,
      HolderType holderType,
      Long accountId,
      Long categoryId,
      List<Long> tagIds) {

    boolean filtered() {
      return accountId != null || categoryId != null || tagIds != null;
    }
  }

  private record Lookup(Map<Long, Account> accounts, Map<Long, Category> categories) {

    @Override
    public String toString() {
      return "Lookup[REDACTED]";
    }

    String accountName(long id) {
      Account account = accounts.get(id);
      return account == null ? UNKNOWN : account.getName();
    }

    String holder(long accountId) {
      HolderType holder = AccountHolderResolver.resolve(accounts.get(accountId), accounts);
      return holder == null ? "" : holder.name();
    }

    String categoryName(long id) {
      Category category = categories.get(id);
      return category == null ? UNKNOWN : category.getName();
    }

    Line line(TransactionResponse t, Long categoryFilter) {
      Account account = accounts.get(t.accountId());
      return new Line(
          t.status(),
          t.dueDate(),
          t.paymentDate(),
          Boolean.TRUE.equals(t.settledByInvoicePayment()),
          account != null && account.holdsBalance(),
          ReportAggregator.slices(
              t.categoryId(),
              t.amount(),
              t.splits(),
              categoryFilter,
              id -> categories.get(id).getType()));
    }
  }

  private final TransactionService transactions;
  private final TransferService transfers;
  private final DashboardService dashboard;
  private final BalanceService balances;
  private final InvoiceService invoices;
  private final TagService tags;
  private final AccountRepository accounts;
  private final CategoryRepository categories;
  private final Clock clock;

  ReportDataService(
      TransactionService transactions,
      TransferService transfers,
      DashboardService dashboard,
      BalanceService balances,
      InvoiceService invoices,
      TagService tags,
      AccountRepository accounts,
      CategoryRepository categories,
      Clock clock) {
    this.transactions = transactions;
    this.transfers = transfers;
    this.dashboard = dashboard;
    this.balances = balances;
    this.invoices = invoices;
    this.tags = tags;
    this.accounts = accounts;
    this.categories = categories;
    this.clock = clock;
  }

  // ---------------------------------------------------------------- CSV

  @Transactional
  public byte[] transactionsCsv(long userId, TransactionFilter filter, CsvDelimiter delimiter) {
    List<TransactionResponse> items = transactions.export(userId, filter, MAX_CSV_ROWS);
    Lookup lookup = lookup(userId);
    CsvWriter csv =
        header(
            delimiter,
            "ID",
            "Vencimento",
            "Pagamento",
            "Natureza",
            "Descrição",
            "Categoria",
            "Conta",
            "Titular",
            "Tipo",
            "Parcela",
            "Total de parcelas",
            "Status",
            "Quitado pela fatura",
            "Tags",
            "Observação",
            "Item do rateio",
            "Valor",
            "Valor com sinal");
    for (TransactionResponse t : items) {
      Line line = lookup.line(t, filter.categoryId());
      boolean installment = t.recurrenceType() == RecurrenceType.INSTALLMENT;
      for (Slice slice : line.slices()) {
        csv.row(
            integer(t.id()),
            date(t.dueDate()),
            date(t.paymentDate()),
            text(kind(slice.kind())),
            text(t.description()),
            text(lookup.categoryName(slice.categoryId())),
            text(lookup.accountName(t.accountId())),
            text(lookup.holder(t.accountId())),
            text(recurrence(t.recurrenceType())),
            integer(installment ? (long) t.installmentNumber() : null),
            integer(installment ? (long) t.totalInstallments() : null),
            text(status(t.status())),
            text(line.settledByInvoice() ? "Sim" : "Não"),
            text(tagNames(t)),
            text(t.notes()),
            text(slice.note()),
            money(slice.amount()),
            money(signed(slice)));
      }
    }
    return csv.toBytes();
  }

  @Transactional
  public byte[] categoriesCsv(long userId, TransactionFilter filter, CsvDelimiter delimiter) {
    List<TransactionResponse> items = transactions.export(userId, filter, MAX_CSV_ROWS);
    Lookup lookup = lookup(userId);
    List<Line> lines = items.stream().map(t -> lookup.line(t, filter.categoryId())).toList();
    CsvWriter csv = header(delimiter, "Natureza", "Categoria", "Valor", "Quantidade", "Percentual");
    for (var total : ReportAggregator.byCategory(lines)) {
      csv.row(
          text(kind(total.kind())),
          text(lookup.categoryName(total.categoryId())),
          money(total.amount()),
          integer((long) total.count()),
          decimal(total.percent()));
    }
    return csv.toBytes();
  }

  @Transactional
  public byte[] transfersCsv(
      long userId,
      YearMonth month,
      LocalDate dateFrom,
      LocalDate dateTo,
      Long accountId,
      HolderType holderType,
      CsvDelimiter delimiter) {
    LocalDate from = dateFrom;
    LocalDate to = dateTo;
    if (month != null) {
      // Mês e intervalo valem juntos (E).
      from = from == null || from.isBefore(month.atDay(1)) ? month.atDay(1) : from;
      to = to == null || to.isAfter(month.atEndOfMonth()) ? month.atEndOfMonth() : to;
    }
    Lookup lookup = lookup(userId);
    CsvWriter csv =
        header(
            delimiter,
            "ID",
            "Data",
            "Origem",
            "Titular da origem",
            "Destino",
            "Titular do destino",
            "Descrição",
            "Agendada",
            "Valor");
    for (TransferResponse t :
        transfersOf(userId, lookup, from, to, accountId, holderType, MAX_CSV_ROWS)) {
      csv.row(
          integer(t.id()),
          date(t.transferDate()),
          text(lookup.accountName(t.fromAccountId())),
          text(lookup.holder(t.fromAccountId())),
          text(lookup.accountName(t.toAccountId())),
          text(lookup.holder(t.toAccountId())),
          text(t.description()),
          text(t.scheduled() ? "Sim" : "Não"),
          money(t.amount()));
    }
    return csv.toBytes();
  }

  // ---------------------------------------------------------------- PDF

  @Transactional
  public PdfReport summary(long userId, SummaryRequest request) {
    boolean monthly = request.month() != null;
    YearMonth first = monthly ? request.month() : YearMonth.of(request.year(), Month.JANUARY);
    YearMonth last = monthly ? request.month() : YearMonth.of(request.year(), Month.DECEMBER);
    TransactionFilter filter =
        new TransactionFilter(
            request.month(),
            request.accountId(),
            request.categoryId(),
            null,
            null,
            null,
            request.holderType(),
            monthly ? null : first.atDay(1),
            monthly ? null : last.atEndOfMonth(),
            request.tagIds(),
            null);
    List<TransactionResponse> items =
        new ArrayList<>(transactions.export(userId, filter, MAX_PDF_ROWS));
    // A listagem vem da mais recente para a mais antiga; no relatório a leitura é cronológica.
    java.util.Collections.reverse(items);
    Lookup lookup = lookup(userId);
    List<Line> lines = items.stream().map(t -> lookup.line(t, request.categoryId())).toList();

    List<Figure> figures = new ArrayList<>();
    List<Section> sections = new ArrayList<>();
    if (request.filtered()) {
      filteredSummary(monthly, lines, lookup, figures, sections);
    } else if (monthly) {
      monthlySummary(userId, request, figures, sections);
    } else {
      annualSummary(userId, request, figures, sections);
    }
    if (!request.filtered()) {
      addBalance(userId, request, last.atEndOfMonth(), figures);
      sections.add(cardSection(userId, request, first, monthly ? 1 : 12, lookup));
    }
    if (request.categoryId() == null && request.tagIds() == null) {
      sections.add(transferSection(userId, request, first, last, lookup));
    }
    sections.add(detailSection(items, lines, lookup, request.categoryId() != null));

    return new PdfReport(
        monthly ? "Relatório mensal" : "Relatório anual",
        monthly ? monthName(first.getMonth()) + " de " + first.getYear() : "" + first.getYear(),
        context(userId, request, lookup),
        request.filtered() ? FILTERED_NOTICE : null,
        figures,
        sections);
  }

  private void monthlySummary(
      long userId, SummaryRequest request, List<Figure> figures, List<Section> sections) {
    DashboardService.Dashboard month =
        dashboard.dashboard(userId, request.month(), request.holderType());
    figures.add(figure("Receitas", month.totalIncome()));
    figures.add(figure("Recebido", month.totalReceived()));
    figures.add(figure("Despesas", month.totalMonth()));
    figures.add(figure("Pago", month.totalPaid()));
    figures.add(figure("A vencer", month.totalToDue()));
    figures.add(figure("Atrasado", month.overdueTotal()));
    figures.add(savingsRate(month.incomeCommitment().savingsRate()));
    if (month.interHolderTransfers() != null) {
      figures.add(figure("Entradas entre PF e PJ", month.interHolderTransfers().inflow()));
      figures.add(figure("Saídas entre PF e PJ", month.interHolderTransfers().outflow()));
    }
    sections.add(dashboardCategories("Despesas por categoria", month.byCategory()));
    sections.add(dashboardCategories("Receitas por categoria", month.byIncomeCategory()));
  }

  private void annualSummary(
      long userId, SummaryRequest request, List<Figure> figures, List<Section> sections) {
    YearMonth december = YearMonth.of(request.year(), Month.DECEMBER);
    var breakdown =
        dashboard.categoryTotals(
            userId, YearMonth.of(request.year(), Month.JANUARY), december, request.holderType());
    List<DashboardService.HistoryPoint> history =
        dashboard.history(userId, 12, december, request.holderType());
    BigDecimal income = BigDecimal.ZERO;
    BigDecimal expense = BigDecimal.ZERO;
    List<Row> months = new ArrayList<>();
    for (DashboardService.HistoryPoint point : history) {
      income = income.add(point.income());
      expense = expense.add(point.expense());
      months.add(monthRow(point.month(), point.income(), point.expense()));
    }
    figures.add(figure("Receitas", income));
    figures.add(figure("Despesas", expense));
    figures.add(figure("Resultado", income.subtract(expense)));
    figures.add(savingsRate(DashboardService.ratioPercent(income.subtract(expense), income)));
    sections.add(monthSection(months));
    sections.add(dashboardCategories("Despesas por categoria", breakdown.expense()));
    sections.add(dashboardCategories("Receitas por categoria", breakdown.income()));
  }

  private void filteredSummary(
      boolean monthly,
      List<Line> lines,
      Lookup lookup,
      List<Figure> figures,
      List<Section> sections) {
    var totals = ReportAggregator.totals(lines, LocalDate.now(clock));
    figures.add(figure("Receitas", totals.income()));
    figures.add(figure("Recebido", totals.received()));
    figures.add(figure("Despesas", totals.expense()));
    figures.add(figure("Pago", totals.paid()));
    if (totals.settledByInvoice().signum() > 0) {
      figures.add(figure("Quitado pela fatura", totals.settledByInvoice()));
    }
    figures.add(figure("A vencer", totals.toDue()));
    figures.add(figure("Atrasado", totals.overdue()));
    figures.add(
        savingsRate(
            DashboardService.ratioPercent(
                totals.income().subtract(totals.expense()), totals.income())));
    if (!monthly) {
      sections.add(
          monthSection(
              ReportAggregator.monthly(lines).stream()
                  .map(p -> monthRow(p.month(), p.income(), p.expense()))
                  .toList()));
    }
    var byCategory = ReportAggregator.byCategory(lines);
    for (CategoryType kind : List.of(CategoryType.EXPENSE, CategoryType.INCOME)) {
      sections.add(
          categorySection(
              kind == CategoryType.EXPENSE ? "Despesas por categoria" : "Receitas por categoria",
              byCategory.stream()
                  .filter(t -> t.kind() == kind)
                  .map(
                      t ->
                          Row.of(
                              lookup.categoryName(t.categoryId()),
                              ReportMoney.format(t.amount()),
                              percent(t.percent())))
                  .toList()));
    }
  }

  private void addBalance(
      long userId, SummaryRequest request, LocalDate periodEnd, List<Figure> figures) {
    LocalDate today = LocalDate.now(clock);
    LocalDate asOf = periodEnd.isBefore(today) ? periodEnd : today;
    figures.add(
        figure(
            "Saldo em " + DAY.format(asOf),
            balances.balancesAt(userId, request.holderType(), asOf).total()));
  }

  private Section cardSection(
      long userId, SummaryRequest request, YearMonth first, int months, Lookup lookup) {
    List<Row> rows = new ArrayList<>();
    for (var card : invoices.projection(userId, first, months, null).cards()) {
      if (!AccountHolderResolver.matches(
          lookup.accounts().get(card.accountId()), request.holderType(), lookup.accounts())) {
        continue;
      }
      BigDecimal total = sum(card.invoices(), MonthTotals::total);
      if (total.signum() != 0) {
        rows.add(
            Row.of(
                card.name(),
                ReportMoney.format(total),
                ReportMoney.format(sum(card.invoices(), MonthTotals::remaining))));
      }
    }
    return new Section(
        "Faturas de cartão",
        List.of(
            new Column("Cartão", 4, false),
            new Column("Total", 2, true),
            new Column("Em aberto", 2, true)),
        rows,
        "Nenhuma fatura no período.");
  }

  private Section transferSection(
      long userId, SummaryRequest request, YearMonth first, YearMonth last, Lookup lookup) {
    List<Row> rows =
        transfersOf(
                userId,
                lookup,
                first.atDay(1),
                last.atEndOfMonth(),
                request.accountId(),
                request.holderType(),
                MAX_PDF_ROWS)
            .reversed()
            .stream()
            .map(
                t ->
                    Row.of(
                        DAY.format(t.transferDate()) + (t.scheduled() ? " (agendada)" : ""),
                        lookup.accountName(t.fromAccountId()),
                        lookup.accountName(t.toAccountId()),
                        t.description() == null ? "" : t.description(),
                        ReportMoney.format(t.amount())))
            .toList();
    return new Section(
        "Transferências",
        List.of(
            new Column("Data", 2, false),
            new Column("Origem", 2.5f, false),
            new Column("Destino", 2.5f, false),
            new Column("Descrição", 3, false),
            new Column("Valor", 2, true)),
        rows,
        "Nenhuma transferência no período.");
  }

  private static Section detailSection(
      List<TransactionResponse> items, List<Line> lines, Lookup lookup, boolean byCategory) {
    List<Row> rows = new ArrayList<>();
    for (int i = 0; i < items.size(); i++) {
      TransactionResponse t = items.get(i);
      List<Slice> slices = lines.get(i).slices();
      // Com filtro de categoria, um rateio pode vir da busca sem nenhuma fatia dela (a troca de
      // categoria do grupo não mexe nas fatias). Não soma nada, então não é listado, como no CSV.
      if (slices.isEmpty()) {
        continue;
      }
      boolean split = t.splits() != null && !t.splits().isEmpty();
      CategoryType kind = slices.get(0).kind();
      String description =
          t.recurrenceType() == RecurrenceType.INSTALLMENT
              ? t.description() + " (" + t.installmentNumber() + "/" + t.totalInstallments() + ")"
              : t.description();
      BigDecimal part = slices.stream().map(Slice::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
      // No recorte por categoria a coluna leva só o que entra no total; o resto é informativo.
      boolean partial = byCategory && part.compareTo(t.amount()) != 0;
      rows.add(
          Row.of(
              DAY.format(t.dueDate()),
              description,
              split ? "Dividido" : lookup.categoryName(t.categoryId()),
              lookup.accountName(t.accountId()),
              status(t.status()),
              partial
                  ? ReportMoney.format(signed(kind, part))
                      + "\nparte de "
                      + ReportMoney.format(t.amount())
                  : ReportMoney.format(signed(kind, t.amount()))));
      if (split) {
        for (Slice slice : slices) {
          rows.add(
              Row.detail(
                  "",
                  slice.note() == null ? "" : slice.note(),
                  lookup.categoryName(slice.categoryId()),
                  "",
                  "",
                  // Já somado na linha principal: repetir aqui dobraria a coluna.
                  partial ? "" : ReportMoney.format(signed(slice))));
        }
      }
    }
    return new Section(
        "Lançamentos",
        List.of(
            new Column("Vencimento", 1.7f, false),
            new Column("Descrição", 3.5f, false),
            new Column("Categoria", 2.2f, false),
            new Column("Conta", 2, false),
            new Column("Status", 1.4f, false),
            new Column("Valor", 2.1f, true)),
        rows,
        EMPTY);
  }

  // ---------------------------------------------------------------- apoio

  private List<String> context(long userId, SummaryRequest request, Lookup lookup) {
    List<String> context = new ArrayList<>();
    context.add("Gerado em " + DAY.format(LocalDate.now(clock)));
    context.add(
        "Titular: " + (request.holderType() == null ? "Todos" : request.holderType().name()));
    if (request.accountId() != null) {
      context.add("Conta: " + lookup.accountName(request.accountId()));
    }
    if (request.categoryId() != null) {
      context.add("Categoria: " + lookup.categoryName(request.categoryId()));
    }
    if (request.tagIds() != null) {
      // Só as tags do próprio usuário têm nome: um id alheio não revela nada.
      String names =
          tags.list(userId).stream()
              .filter(tag -> request.tagIds().contains(tag.id()))
              .map(TagResponse::name)
              .collect(Collectors.joining(", "));
      context.add("Tags: " + (names.isEmpty() ? UNKNOWN : names));
    }
    return context;
  }

  private List<TransferResponse> transfersOf(
      long userId,
      Lookup lookup,
      LocalDate from,
      LocalDate to,
      Long accountId,
      HolderType holderType,
      int maxRows) {
    return transfers.export(userId, from, to, accountId, maxRows).stream()
        .filter(
            t ->
                holderType == null
                    || AccountHolderResolver.matches(
                        lookup.accounts().get(t.fromAccountId()), holderType, lookup.accounts())
                    || AccountHolderResolver.matches(
                        lookup.accounts().get(t.toAccountId()), holderType, lookup.accounts()))
        .toList();
  }

  private Lookup lookup(long userId) {
    return new Lookup(
        accounts.findAllOfUser(userId).stream()
            .collect(Collectors.toMap(Account::getId, Function.identity())),
        categories.findAllOfUser(userId).stream()
            .collect(Collectors.toMap(Category::getId, Function.identity())));
  }

  private static CsvWriter header(CsvDelimiter delimiter, String... titles) {
    CsvWriter.Cell[] cells = new CsvWriter.Cell[titles.length];
    for (int i = 0; i < titles.length; i++) {
      cells[i] = text(titles[i]);
    }
    return new CsvWriter(delimiter).row(cells);
  }

  private static Section dashboardCategories(
      String title, List<DashboardService.CategoryAmount> categories) {
    BigDecimal total =
        categories.stream()
            .map(DashboardService.CategoryAmount::amount)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
    return categorySection(
        title,
        categories.stream()
            .map(
                c -> {
                  Double share = DashboardService.ratioPercent(c.amount(), total);
                  return Row.of(
                      c.name(),
                      ReportMoney.format(c.amount()),
                      percent(share == null ? null : BigDecimal.valueOf(share)));
                })
            .toList());
  }

  private static Section categorySection(String title, List<Row> rows) {
    return new Section(
        title,
        List.of(
            new Column("Categoria", 5, false),
            new Column("Valor", 2, true),
            new Column("%", 1, true)),
        rows,
        EMPTY);
  }

  private static Section monthSection(List<Row> rows) {
    return new Section(
        "Evolução mensal",
        List.of(
            new Column("Mês", 3, false),
            new Column("Receitas", 2, true),
            new Column("Despesas", 2, true),
            new Column("Resultado", 2, true)),
        rows,
        EMPTY);
  }

  private static Row monthRow(YearMonth month, BigDecimal income, BigDecimal expense) {
    return Row.of(
        monthName(month.getMonth()),
        ReportMoney.format(income),
        ReportMoney.format(expense),
        ReportMoney.format(income.subtract(expense)));
  }

  private static Figure figure(String label, BigDecimal value) {
    return new Figure(label, ReportMoney.format(value));
  }

  private static Figure savingsRate(Double rate) {
    return new Figure("Taxa de poupança", percent(rate == null ? null : BigDecimal.valueOf(rate)));
  }

  private static String percent(BigDecimal value) {
    return value == null ? UNKNOWN : value.toPlainString().replace('.', ',') + "%";
  }

  private static BigDecimal sum(List<MonthTotals> months, Function<MonthTotals, BigDecimal> value) {
    return months.stream().map(value).reduce(BigDecimal.ZERO, BigDecimal::add);
  }

  private static String monthName(Month month) {
    return month.getDisplayName(TextStyle.FULL, PT_BR);
  }

  private static String kind(CategoryType kind) {
    return kind == CategoryType.INCOME ? "Receita" : "Despesa";
  }

  private static String status(TransactionStatus status) {
    return status == TransactionStatus.PAID ? "Pago" : "Pendente";
  }

  private static String recurrence(RecurrenceType type) {
    return switch (type) {
      case FIXED -> "Fixo";
      case VARIABLE -> "Variável";
      case INSTALLMENT -> "Parcelado";
    };
  }

  private static String tagNames(TransactionResponse t) {
    return t.tags() == null
        ? ""
        : t.tags().stream().map(TagResponse::name).collect(Collectors.joining(", "));
  }

  private static BigDecimal signed(Slice slice) {
    return signed(slice.kind(), slice.amount());
  }

  private static BigDecimal signed(CategoryType kind, BigDecimal amount) {
    return kind == CategoryType.INCOME ? amount : amount.negate();
  }
}
