import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  AnticipateInstallmentsRequest,
  CategoryType,
  GroupImpact,
  HolderType,
  Money,
  Month,
  RecurrenceType,
  Transaction,
  TransactionGroupDetail,
  TransactionGroupInput,
  TransactionGroupUpdate,
  TransactionPage,
  TransactionPatch,
  TransactionStatus,
} from '@gefinc/core-models';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

export interface TransactionFilter {
  month?: Month;
  accountId?: number;
  categoryId?: number;
  kind?: CategoryType;
  recurrenceType?: RecurrenceType;
  status?: TransactionStatus;
  holderType?: HolderType;
  /** Vencimento a partir desta data (`AAAA-MM-DD`, inclusiva). */
  dateFrom?: string;
  /** Vencimento até esta data (`AAAA-MM-DD`, inclusiva). */
  dateTo?: string;
  /** Filtra lançamentos associados a qualquer uma das tags informadas. */
  tagIds?: number[];
  /** Busca literal por descrição ou observação (sem diferenciar maiúsculas e minúsculas). */
  q?: string;
  page?: number;
  size?: number;
}

/** Cabeçalho `Idempotency-Key`, enviado só quando há chave (o web não usa). */
function idempotencyHeaders(key?: string): HttpHeaders {
  return key ? new HttpHeaders({ 'Idempotency-Key': key }) : new HttpHeaders();
}

/** Lançamentos: grupos (avulso, fixo, parcelado) e suas ocorrências. */
@Injectable({ providedIn: 'root' })
export class TransactionsApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  list(filter: TransactionFilter = {}): Observable<TransactionPage> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(filter)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== undefined && item !== null && item !== '') {
            params = params.append(key, String(item));
          }
        }
      } else if (value !== undefined && value !== null && value !== '') {
        params = params.set(key, String(value));
      }
    }
    return this.http.get<TransactionPage>(`${this.base}/transactions`, { params });
  }

  get(id: number): Observable<Transaction> {
    return this.http.get<Transaction>(`${this.base}/transactions/${id}`);
  }

  patch(id: number, body: TransactionPatch): Observable<Transaction> {
    return this.http.patch<Transaction>(`${this.base}/transactions/${id}`, body);
  }

  /** `idempotencyKey` (UUID) é usado pelo app ao reenviar operações feitas offline. */
  pay(id: number, paymentDate: string, idempotencyKey?: string, paidFromAccountId?: number): Observable<Transaction> {
    return this.http.post<Transaction>(
      `${this.base}/transactions/${id}/pay`,
      { paymentDate, ...(paidFromAccountId !== undefined ? { paidFromAccountId } : {}) },
      { headers: idempotencyHeaders(idempotencyKey) },
    );
  }

  unpay(id: number, idempotencyKey?: string): Observable<Transaction> {
    return this.http.post<Transaction>(`${this.base}/transactions/${id}/unpay`, null, {
      headers: idempotencyHeaders(idempotencyKey),
    });
  }

  createGroup(input: TransactionGroupInput, idempotencyKey?: string): Observable<TransactionGroupDetail> {
    return this.http.post<TransactionGroupDetail>(`${this.base}/transaction-groups`, input, {
      headers: idempotencyHeaders(idempotencyKey),
    });
  }

  getGroup(id: number): Observable<TransactionGroupDetail> {
    return this.http.get<TransactionGroupDetail>(`${this.base}/transaction-groups/${id}`);
  }

  updateGroup(id: number, body: TransactionGroupUpdate): Observable<TransactionGroupDetail> {
    return this.http.put<TransactionGroupDetail>(`${this.base}/transaction-groups/${id}`, body);
  }

  groupImpact(id: number): Observable<GroupImpact> {
    return this.http.get<GroupImpact>(`${this.base}/transaction-groups/${id}/impact`);
  }

  /** Emite `true` quando a exclusão só foi guardada (resposta 202, app móvel sem conexão) e `false` quando o servidor a aplicou. */
  deleteGroup(id: number): Observable<boolean> {
    const params = new HttpParams().set('confirm', true);
    return this.http
      .delete<void>(`${this.base}/transaction-groups/${id}`, { params, observe: 'response' })
      .pipe(map((response) => response.status === 202));
  }

  /** `fromInstallmentNumber`, se informado, prevalece sobre o mês. Informe `amount`, `categoryId` ou os dois. */
  changeAmount(
    id: number,
    fromMonth: Month,
    amount: Money | undefined,
    fromInstallmentNumber?: number,
    categoryId?: number,
  ): Observable<TransactionGroupDetail> {
    return this.http.post<TransactionGroupDetail>(`${this.base}/transaction-groups/${id}/amount-changes`, {
      fromMonth,
      ...(amount !== undefined ? { amount } : {}),
      ...(fromInstallmentNumber !== undefined ? { fromInstallmentNumber } : {}),
      ...(categoryId !== undefined ? { categoryId } : {}),
    });
  }

  endGroup(id: number, endMonth: Month): Observable<TransactionGroupDetail> {
    return this.http.post<TransactionGroupDetail>(`${this.base}/transaction-groups/${id}/end`, { endMonth });
  }

  anticipateGroup(
    id: number,
    body: AnticipateInstallmentsRequest,
    idempotencyKey?: string,
  ): Observable<TransactionGroupDetail> {
    return this.http.post<TransactionGroupDetail>(`${this.base}/transaction-groups/${id}/anticipate`, body, {
      headers: idempotencyHeaders(idempotencyKey),
    });
  }
}
