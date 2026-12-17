import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { AlertPreference, AlertPreferenceInput, FinancialAlert, FinancialAlertList } from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

export interface ListAlertsOptions {
  includeRead?: boolean;
  includeDismissed?: boolean;
}

@Injectable({ providedIn: 'root' })
export class AlertsApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  list(options: ListAlertsOptions = {}): Observable<FinancialAlertList> {
    let params = new HttpParams();
    if (options.includeRead !== undefined) {
      params = params.set('includeRead', String(options.includeRead));
    }
    if (options.includeDismissed !== undefined) {
      params = params.set('includeDismissed', String(options.includeDismissed));
    }
    return this.http.get<FinancialAlertList>(`${this.base}/alerts`, { params });
  }

  markRead(id: number): Observable<FinancialAlert> {
    return this.http.post<FinancialAlert>(`${this.base}/alerts/${id}/read`, {});
  }

  dismiss(id: number): Observable<FinancialAlert> {
    return this.http.post<FinancialAlert>(`${this.base}/alerts/${id}/dismiss`, {});
  }

  getPreferences(): Observable<AlertPreference> {
    return this.http.get<AlertPreference>(`${this.base}/alerts/preferences`);
  }

  updatePreferences(input: AlertPreferenceInput): Observable<AlertPreference> {
    return this.http.put<AlertPreference>(`${this.base}/alerts/preferences`, input);
  }
}
