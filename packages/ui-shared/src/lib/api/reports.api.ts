import { HttpClient, HttpErrorResponse, HttpParams, type HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { CategoryType, CsvDelimiter, HolderType, Month, TransactionStatus } from '@gefinc/core-models';
import { todayIso } from '@gefinc/utils';
import { type Observable, catchError, from, map, switchMap, throwError } from 'rxjs';
import type { ExportedFile } from '../export/file-delivery';
import { API_BASE_URL } from './api.tokens';

/** Filtros das exportações; cada endpoint usa só os que entende. */
export interface ReportFilter {
  month?: Month;
  year?: number;
  dateFrom?: string;
  dateTo?: string;
  accountId?: number;
  categoryId?: number;
  kind?: CategoryType;
  status?: TransactionStatus;
  holderType?: HolderType | null;
  tagIds?: number[];
  q?: string;
}

const TRANSACTION_KEYS = ['month', 'dateFrom', 'dateTo', 'accountId', 'categoryId', 'kind', 'status', 'holderType', 'tagIds', 'q'] as const;
const TRANSFER_KEYS = ['month', 'dateFrom', 'dateTo', 'accountId', 'holderType'] as const;
const SUMMARY_KEYS = ['month', 'year', 'holderType', 'accountId', 'categoryId', 'tagIds'] as const;

/** Nome simples, sem caminho: é usado para gravar o arquivo no aparelho. */
const SAFE_FILENAME = /filename="([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)"/;

function paramsOf(filter: ReportFilter, keys: readonly (keyof ReportFilter)[]): HttpParams {
  let params = new HttpParams();
  for (const key of keys) {
    const value = filter[key];
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null && item !== '' && item !== 0) {
        params = params.append(key, item);
      }
    }
  }
  return params;
}

function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

function parseProblem(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Numa requisição de blob o corpo do erro também vem como blob: devolve o problema já interpretado. */
function readBlobError(error: unknown): Observable<never> {
  if (!(error instanceof HttpErrorResponse) || !(error.error instanceof Blob)) {
    return throwError(() => error);
  }
  return from(readText(error.error)).pipe(
    switchMap((text) =>
      throwError(
        () =>
          new HttpErrorResponse({
            error: parseProblem(text),
            status: error.status,
            statusText: error.statusText,
            headers: error.headers,
            url: error.url ?? undefined,
          }),
      ),
    ),
  );
}

/** Exportações em CSV e PDF dos dados do usuário. */
@Injectable({ providedIn: 'root' })
export class ReportsApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  transactionsCsv(filter: ReportFilter, delimiter: CsvDelimiter): Observable<ExportedFile> {
    return this.download('transactions.csv', paramsOf(filter, TRANSACTION_KEYS).set('delimiter', delimiter), `lancamentos-${todayIso()}.csv`);
  }

  categoriesCsv(filter: ReportFilter, delimiter: CsvDelimiter): Observable<ExportedFile> {
    return this.download('categories.csv', paramsOf(filter, TRANSACTION_KEYS).set('delimiter', delimiter), `categorias-${todayIso()}.csv`);
  }

  transfersCsv(filter: ReportFilter, delimiter: CsvDelimiter): Observable<ExportedFile> {
    return this.download('transfers.csv', paramsOf(filter, TRANSFER_KEYS).set('delimiter', delimiter), `transferencias-${todayIso()}.csv`);
  }

  /** Exige exatamente um entre `month` e `year`. */
  summaryPdf(filter: ReportFilter): Observable<ExportedFile> {
    return this.download('summary.pdf', paramsOf(filter, SUMMARY_KEYS), `relatorio-${filter.month ?? filter.year}.pdf`);
  }

  private download(path: string, params: HttpParams, fallback: string): Observable<ExportedFile> {
    return this.http.get(`${this.base}/reports/${path}`, { params, responseType: 'blob', observe: 'response' }).pipe(
      map((response: HttpResponse<Blob>) => ({
        blob: response.body as Blob,
        filename: SAFE_FILENAME.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? `gefinc-${fallback}`,
      })),
      catchError(readBlobError),
    );
  }
}
