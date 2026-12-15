import { HttpClient, HttpHeaders, HttpParams, type HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  Goal,
  GoalContribution,
  GoalContributionInput,
  GoalInput,
  GoalPatch,
  GoalStatus,
  GoalsSummary,
} from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

function idempotencyHeaders(idempotencyKey?: string): HttpHeaders | undefined {
  return idempotencyKey ? new HttpHeaders({ 'Idempotency-Key': idempotencyKey }) : undefined;
}

/** Metas financeiras e Caixinhas / Reservas. */
@Injectable({ providedIn: 'root' })
export class GoalsApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  list(status?: GoalStatus): Observable<GoalsSummary> {
    const params = status ? new HttpParams().set('status', status) : new HttpParams();
    return this.http.get<GoalsSummary>(`${this.base}/goals`, { params });
  }

  create(input: GoalInput): Observable<Goal> {
    return this.http.post<Goal>(`${this.base}/goals`, input);
  }

  patch(goalId: number, patch: GoalPatch): Observable<Goal> {
    return this.http.patch<Goal>(`${this.base}/goals/${goalId}`, patch);
  }

  delete(goalId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/goals/${goalId}`);
  }

  listContributions(goalId: number): Observable<GoalContribution[]> {
    return this.http.get<GoalContribution[]>(`${this.base}/goals/${goalId}/contributions`);
  }

  /**
   * Aporte (valor positivo, sai da conta) ou resgate (negativo, entra na conta). Devolve a resposta inteira:
   * `Idempotent-Replayed` diz se o servidor já tinha registrado esta chave.
   */
  addContribution(
    goalId: number,
    input: GoalContributionInput,
    idempotencyKey?: string,
  ): Observable<HttpResponse<GoalContribution>> {
    return this.http.post<GoalContribution>(`${this.base}/goals/${goalId}/contributions`, input, {
      headers: idempotencyHeaders(idempotencyKey),
      observe: 'response',
    });
  }

  /** Desfaz um aporte ou resgate (não há edição). A chave faz o reenvio não excluir duas vezes. */
  deleteContribution(goalId: number, contributionId: number, idempotencyKey?: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/goals/${goalId}/contributions/${contributionId}`, {
      headers: idempotencyHeaders(idempotencyKey),
    });
  }
}
