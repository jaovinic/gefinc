import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { PurchaseSimulationInput, PurchaseSimulationResult } from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

/** Simulador "Posso comprar isso?" (stateless, sem persistência). */
@Injectable({ providedIn: 'root' })
export class SimulationsApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  simulatePurchase(input: PurchaseSimulationInput): Observable<PurchaseSimulationResult> {
    return this.http.post<PurchaseSimulationResult>(`${this.base}/simulations/purchase`, input);
  }
}
