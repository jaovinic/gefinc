import type { FinancialAlert } from '@gefinc/core-models';
import type { AppPaths } from '../layout/app-paths';

export interface AlertDestination {
  readonly commands: string[];
  readonly queryParams?: Record<string, string>;
}

/** Resolve o destino de navegação no app (web ou mobile) a partir do recurso associado ao alerta. */
export function alertDestination(alert: FinancialAlert, paths: AppPaths): AlertDestination | null {
  const month = alert.referenceMonth ?? undefined;
  switch (alert.resourceType) {
    case 'BUDGET':
      return {
        commands: [paths.budgets ?? '/budgets'],
        queryParams: month ? { month } : undefined,
      };
    case 'CARD_INVOICE': {
      const queryParams: Record<string, string> = {};
      if (alert.resourceId != null) {
        queryParams['accountId'] = String(alert.resourceId);
      }
      if (month) {
        queryParams['month'] = month;
      }
      return {
        commands: [paths.invoices ?? '/invoices'],
        queryParams: Object.keys(queryParams).length > 0 ? queryParams : undefined,
      };
    }
    case 'ACCOUNT':
      return { commands: [paths.accounts] };
    case 'CASHFLOW':
      return {
        commands: [paths.cashflow ?? '/cashflow'],
        queryParams: month ? { month } : undefined,
      };
    case 'TRANSACTION':
      return {
        commands: [paths.transactions],
        queryParams: month ? { month } : undefined,
      };
    case 'CATEGORY': {
      const queryParams: Record<string, string> = {};
      if (alert.resourceId != null) {
        queryParams['categoryId'] = String(alert.resourceId);
      }
      if (month) {
        queryParams['month'] = month;
      }
      return {
        commands: [paths.transactions],
        queryParams: Object.keys(queryParams).length > 0 ? queryParams : undefined,
      };
    }
    default:
      return null;
  }
}
