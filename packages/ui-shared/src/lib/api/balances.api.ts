import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Balances, HolderType } from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

/** Saldo por conta e saldo geral (soma das contas) até hoje. */
@Injectable({ providedIn: 'root' })
export class BalancesApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  get(holderType?: HolderType | null): Observable<Balances> {
    const params = holderType ? new HttpParams().set('holderType', holderType) : undefined;
    return this.http.get<Balances>(`${this.base}/balances`, params ? { params } : {});
  }
}
