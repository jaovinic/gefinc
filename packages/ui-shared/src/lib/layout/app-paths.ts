import { InjectionToken } from '@angular/core';

/** Caminhos de navegação que as telas compartilhadas usam em atalhos (web e mobile têm rotas diferentes). */
export interface AppPaths {
  transactions: string;
  accounts: string;
  budgets?: string;
  goals?: string;
  newEntry?: string;
  simulator?: string;
  invoices?: string;
  cashflow?: string;
  alerts?: string;
}

export const APP_PATHS = new InjectionToken<AppPaths>('APP_PATHS', {
  providedIn: 'root',
  factory: () => ({
    transactions: '/transactions',
    accounts: '/accounts',
    budgets: '/budgets',
    goals: '/goals',
    simulator: '/simulator',
    invoices: '/invoices',
    cashflow: '/cashflow',
    alerts: '/alerts',
  }),
});
