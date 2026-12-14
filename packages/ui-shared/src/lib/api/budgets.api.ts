import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { BudgetsSummary, CategoryBudgetInput, CategoryBudgetItem, Month } from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

/** Orçamentos mensais (tetos de gasto) por categoria de despesa. */
@Injectable({ providedIn: 'root' })
export class BudgetsApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  get(month: Month): Observable<BudgetsSummary> {
    const params = new HttpParams().set('month', month);
    return this.http.get<BudgetsSummary>(`${this.base}/budgets`, { params });
  }

  upsert(categoryId: number, input: CategoryBudgetInput, month?: Month): Observable<CategoryBudgetItem> {
    const params = month ? new HttpParams().set('month', month) : new HttpParams();
    return this.http.put<CategoryBudgetItem>(`${this.base}/budgets/${categoryId}`, input, { params });
  }

  remove(categoryId: number, month?: Month): Observable<void> {
    const params = month ? new HttpParams().set('month', month) : new HttpParams();
    return this.http.delete<void>(`${this.base}/budgets/${categoryId}`, { params });
  }
}
