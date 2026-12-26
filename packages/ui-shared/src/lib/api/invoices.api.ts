import { HttpClient, HttpParams, type HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { CashflowDaily, CashflowMonth, HolderType, Invoice, InvoiceProjection, Money, Month } from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

function idempotencyHeader(key: string | undefined): Record<string, string> {
  return key ? { 'Idempotency-Key': key } : {};
}

/** Faturas de cartão, pagamentos de fatura, projeção e fluxo de caixa mensal. */
@Injectable({ providedIn: 'root' })
export class InvoicesApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  invoice(accountId: number, month: Month): Observable<Invoice> {
    return this.http.get<Invoice>(`${this.base}/accounts/${accountId}/invoices/${month}`);
  }

  /** `observe: 'response'`: `Idempotent-Replayed` diz se o servidor já tinha registrado esta chave. */
  pay(accountId: number, month: Month, amount: Money, paidAt: string, idempotencyKey?: string): Observable<HttpResponse<Invoice>> {
    return this.http.post<Invoice>(
      `${this.base}/accounts/${accountId}/invoices/${month}/payments`,
      { amount, paidAt },
      { headers: idempotencyHeader(idempotencyKey), observe: 'response' },
    );
  }

  /** Paga a fatura pelo saldo restante total. */
  settle(accountId: number, month: Month, paidAt: string, idempotencyKey?: string): Observable<HttpResponse<Invoice>> {
    return this.http.post<Invoice>(
      `${this.base}/accounts/${accountId}/invoices/${month}/payments/settle`,
      { paidAt },
      { headers: idempotencyHeader(idempotencyKey), observe: 'response' },
    );
  }

  undoPayment(paymentId: number): Observable<Invoice> {
    return this.http.delete<Invoice>(`${this.base}/invoice-payments/${paymentId}`);
  }

  projection(from: Month, months = 12, accountId?: number): Observable<InvoiceProjection> {
    let params = new HttpParams().set('from', from).set('months', months);
    if (accountId !== undefined) {
      params = params.set('accountId', accountId);
    }
    return this.http.get<InvoiceProjection>(`${this.base}/invoices/projection`, { params });
  }

  cashflow(from: Month, months = 12, holderType?: HolderType | null): Observable<CashflowMonth[]> {
    let params = new HttpParams().set('from', from).set('months', months);
    if (holderType) {
      params = params.set('holderType', holderType);
    }
    return this.http.get<CashflowMonth[]>(`${this.base}/cashflow`, { params });
  }

  cashflowDaily(month: Month, holderType?: HolderType | null): Observable<CashflowDaily> {
    let params = new HttpParams().set('month', month);
    if (holderType) {
      params = params.set('holderType', holderType);
    }
    return this.http.get<CashflowDaily>(`${this.base}/cashflow/daily`, { params });
  }
}
