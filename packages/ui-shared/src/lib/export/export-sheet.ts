import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import type { CategoryType, CsvDelimiter, HolderType, Month, TransactionStatus } from '@gefinc/core-models';
import { currentMonth, isoToBR } from '@gefinc/utils';
import { from, switchMap } from 'rxjs';
import { CLIENT_KIND } from '../api/api.tokens';
import { isOfflineProblem, messageFor, toProblem } from '../api/problem';
import { type ReportFilter, ReportsApi } from '../api/reports.api';
import { MonthPicker } from '../month-picker/month-picker';
import { Select, type SelectOption } from '../select/select';
import { FILE_DELIVERY } from './file-delivery';

export type ExportFormat = 'pdf' | 'transactions' | 'categories' | 'transfers';
type ExportPeriod = 'month' | 'year' | 'all';

/** Filtros ativos na tela de onde a exportação foi aberta. */
export interface ExportContext {
  /** `null` quando a tela filtra por intervalo de datas. */
  month: Month | null;
  dateFrom?: string;
  dateTo?: string;
  holderType?: HolderType | null;
  accountId?: number;
  categoryId?: number;
  kind?: CategoryType;
  status?: TransactionStatus;
  tagIds?: number[];
  q?: string;
  /** Tipo de arquivo já marcado ao abrir. */
  format?: ExportFormat;
}

const YEARS_BACK = 10;
const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: 'pdf', label: 'Relatório em PDF' },
  { value: 'transactions', label: 'Lançamentos (CSV)' },
  { value: 'categories', label: 'Resumo por categoria (CSV)' },
  { value: 'transfers', label: 'Transferências (CSV)' },
];

/** Escolha do arquivo e do período; os demais filtros vêm da tela. */
@Component({
  selector: 'gef-export-sheet',
  imports: [FormsModule, MonthPicker, Select],
  template: `
    <div class="mt-3 space-y-4">
      <fieldset class="space-y-2">
        <legend class="mb-1 font-semibold">O que exportar</legend>
        @for (option of formats; track option.value) {
          <label class="flex min-h-8 items-center gap-2">
            <input type="radio" name="gef-export-format" [checked]="format() === option.value" (change)="format.set(option.value)" [attr.data-testid]="'export-format-' + option.value" />
            {{ option.label }}
          </label>
        }
      </fieldset>

      <fieldset class="space-y-2">
        <legend class="mb-1 font-semibold">Período</legend>
        <label class="flex min-h-8 items-center gap-2">
          <input type="radio" name="gef-export-period" [checked]="effectivePeriod() === 'month'" (change)="period.set('month')" data-testid="export-period-screen" />
          {{ format() === 'pdf' ? 'Mensal' : screenPeriodLabel() }}
        </label>
        @if (format() === 'pdf' && effectivePeriod() === 'month') {
          <gef-month-picker [(value)]="pdfMonth" />
        }
        <label class="flex min-h-8 items-center gap-2">
          <input type="radio" name="gef-export-period" [checked]="effectivePeriod() === 'year'" (change)="period.set('year')" data-testid="export-period-year" />
          Ano inteiro
        </label>
        @if (effectivePeriod() === 'year') {
          <gef-select ariaLabel="Ano" [options]="years" [ngModel]="year()" (ngModelChange)="year.set($event)" />
        }
        @if (format() !== 'pdf') {
          <label class="flex min-h-8 items-center gap-2">
            <input type="radio" name="gef-export-period" [checked]="effectivePeriod() === 'all'" (change)="period.set('all')" data-testid="export-period-all" />
            Todo o histórico
          </label>
        }
      </fieldset>

      @if (format() !== 'pdf') {
        <fieldset class="space-y-2">
          <legend class="mb-1 font-semibold">Separador</legend>
          <label class="flex min-h-8 items-center gap-2">
            <input type="radio" name="gef-export-delimiter" [checked]="delimiter() === 'semicolon'" (change)="delimiter.set('semicolon')" data-testid="export-delimiter-semicolon" />
            Ponto e vírgula (Excel em português)
          </label>
          <label class="flex min-h-8 items-center gap-2">
            <input type="radio" name="gef-export-delimiter" [checked]="delimiter() === 'comma'" (change)="delimiter.set('comma')" data-testid="export-delimiter-comma" />
            Vírgula (internacional)
          </label>
        </fieldset>
      }

      @if (ignored()) {
        <p class="text-caption text-gefinc-muted" data-testid="export-ignored">{{ ignored() }}</p>
      }
      @if (format() === 'pdf' && narrowed()) {
        <p class="text-caption text-gefinc-muted">Com conta, categoria ou tags o relatório sai como recorte filtrado, sem saldo e sem faturas.</p>
      }
      @if (mobile) {
        <p class="text-caption text-gefinc-muted">Alterações ainda não enviadas ao servidor não entram no arquivo.</p>
      }
      @if (error()) {
        <div class="gef-alert-error" role="alert" data-testid="export-error">{{ error() }}</div>
      }

      <button type="button" class="gef-btn-primary" data-testid="export-submit" [disabled]="busy()" (click)="submit()">
        {{ busy() ? 'Gerando…' : 'Exportar' }}
      </button>
    </div>
  `,
})
export class ExportSheet implements OnInit {
  private readonly api = inject(ReportsApi);
  private readonly loadDelivery = inject(FILE_DELIVERY);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly mobile = inject(CLIENT_KIND) === 'mobile';

  readonly context = input.required<ExportContext>();
  readonly done = output<void>();
  readonly busyChange = output<boolean>();

  protected readonly formats = FORMATS;
  protected readonly format = signal<ExportFormat>('transactions');
  protected readonly period = signal<ExportPeriod>('month');
  protected readonly delimiter = signal<CsvDelimiter>('semicolon');
  protected readonly pdfMonth = signal(currentMonth());
  protected readonly year = signal(new Date().getFullYear());
  protected years: SelectOption[] = [];
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** O PDF não tem "todo o histórico". */
  protected readonly effectivePeriod = computed<ExportPeriod>(() => (this.format() === 'pdf' && this.period() === 'all' ? 'month' : this.period()));

  protected readonly screenPeriodLabel = computed(() => {
    const { month, dateFrom, dateTo } = this.context();
    if (month) {
      return `Mês da tela: ${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;
    }
    const from = dateFrom ? `de ${isoToBR(dateFrom)} ` : '';
    return `Período da tela: ${from}${dateTo ? `até ${isoToBR(dateTo)}` : 'em diante'}`;
  });

  protected readonly narrowed = computed(() => {
    const c = this.context();
    return !!c.accountId || !!c.categoryId || !!c.tagIds?.length;
  });

  /** Filtros da tela que o arquivo escolhido não entende: nunca são ignorados em silêncio. */
  protected readonly ignored = computed(() => {
    const c = this.context();
    const format = this.format();
    if (format === 'transactions' || format === 'categories') {
      return null;
    }
    const names = [
      c.kind && 'natureza',
      c.status && 'status',
      format === 'transfers' && c.categoryId && 'categoria',
      format === 'transfers' && c.tagIds?.length && 'tags',
      c.q && 'busca',
      format === 'pdf' && (c.dateFrom || c.dateTo) && 'intervalo de datas',
    ].filter(Boolean);
    if (names.length === 0) {
      return null;
    }
    const target = format === 'pdf' ? 'ao PDF' : 'às transferências';
    return `Filtros da tela que não se aplicam ${target}: ${names.join(', ')}.`;
  });

  ngOnInit(): void {
    const { month, dateFrom, format } = this.context();
    if (format) {
      this.format.set(format);
    }
    if (month) {
      this.pdfMonth.set(month);
    }
    const current = new Date().getFullYear();
    const selected = Number((month ?? dateFrom ?? '').slice(0, 4)) || current;
    this.year.set(selected);
    const first = Math.min(selected, current - YEARS_BACK);
    const last = Math.max(selected, current + 1);
    this.years = Array.from({ length: last - first + 1 }, (_, i) => ({ value: last - i, label: String(last - i) }));
  }

  protected submit(): void {
    if (this.busy()) {
      return;
    }
    this.setBusy(true);
    this.error.set(null);
    this.request()
      .pipe(
        switchMap((file) => from(this.loadDelivery().then((delivery) => delivery.deliver(file)))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.setBusy(false);
          this.done.emit();
        },
        error: (e: unknown) => {
          this.setBusy(false);
          this.error.set(this.describe(e));
        },
      });
  }

  private setBusy(value: boolean): void {
    this.busy.set(value);
    this.busyChange.emit(value);
  }

  private request() {
    const filter = this.filter();
    switch (this.format()) {
      case 'pdf':
        return this.api.summaryPdf(filter);
      case 'transactions':
        return this.api.transactionsCsv(filter, this.delimiter());
      case 'categories':
        return this.api.categoriesCsv(filter, this.delimiter());
      case 'transfers':
        return this.api.transfersCsv(filter, this.delimiter());
    }
  }

  private filter(): ReportFilter {
    const { month, dateFrom, dateTo, holderType, accountId, categoryId, kind, status, tagIds, q } = this.context();
    const rest = { holderType, accountId, categoryId, kind, status, tagIds, q };
    const period = this.effectivePeriod();
    const year = this.year();
    if (this.format() === 'pdf') {
      return { ...rest, ...(period === 'year' ? { year } : { month: this.pdfMonth() }) };
    }
    if (period === 'all') {
      return rest;
    }
    if (period === 'year') {
      return { ...rest, dateFrom: `${year}-01-01`, dateTo: `${year}-12-31` };
    }
    return { ...rest, month: month ?? undefined, dateFrom, dateTo };
  }

  private describe(error: unknown): string {
    // Falha ao salvar ou compartilhar não é erro HTTP.
    if (!(error instanceof HttpErrorResponse)) {
      return 'Não foi possível salvar o arquivo. Tente novamente.';
    }
    const problem = toProblem(error);
    if (isOfflineProblem(problem)) {
      return 'Exportar precisa de conexão com a internet.';
    }
    // Na cota de exportação, o texto do servidor é mais preciso que o genérico de tentativas.
    return problem.code === 'TOO_MANY_REQUESTS' ? (problem.detail ?? messageFor(problem)) : messageFor(problem);
  }
}
