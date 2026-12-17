import type { AccountUsage, AdminUserPage, Goal, GoalAutoContribution, GoalAutoContributionInput, GoalSkippedContribution, GoalSkippedDismissInput, GoalsSummary, SystemStatus, Transfer, TransferInput, TransferPage, TransferUpdate, UserProfile } from './models';
import { ADMIN_ERROR_CODES, ACCOUNT_ICONS, ACCOUNT_TYPES, CATEGORY_TYPES, HOLDER_TYPES, ERROR_CODES, RECURRENCE_TYPES, TRANSACTION_STATUSES, TRANSFERABLE_ACCOUNT_TYPES } from './models';

describe('core-models', () => {
  it('expõe os valores dos enums do contrato', () => {
    expect(ACCOUNT_TYPES).toEqual(['CHECKING', 'CASH', 'CREDIT_CARD', 'STORE_CREDIT']);
    expect(HOLDER_TYPES).toEqual(['PF', 'PJ']);
    expect(ACCOUNT_ICONS).toHaveLength(16);
    expect(ACCOUNT_ICONS).toContain('card-gold');
    expect(CATEGORY_TYPES).toEqual(['INCOME', 'EXPENSE']);
    expect(RECURRENCE_TYPES).toEqual(['FIXED', 'VARIABLE', 'INSTALLMENT']);
    expect(TRANSACTION_STATUSES).toEqual(['PENDING', 'PAID']);
    expect(TRANSFERABLE_ACCOUNT_TYPES).toEqual(['CHECKING', 'CASH']);
  });

  it('expõe os códigos de erro tratados pelas interfaces', () => {
    expect(ERROR_CODES.staleVersion).toBe('STALE_VERSION');
    expect(ERROR_CODES.invoiceBalanceViolation).toBe('INVOICE_BALANCE_VIOLATION');
    expect(ERROR_CODES.exportBusy).toBe('EXPORT_BUSY');
    expect(ERROR_CODES.exportInProgress).toBe('EXPORT_IN_PROGRESS');
  });

  it('descreve as transferências entre contas como no contrato', () => {
    const input: TransferInput = { fromAccountId: 1, toAccountId: 2, amount: '10.00', transferDate: '2026-11-10' };
    const update: TransferUpdate = { ...input, description: 'Reserva', version: 0 };
    const transfer: Transfer = { id: 7, ...input, scheduled: false, version: 0 };
    const page: TransferPage = { content: [transfer], page: 0, size: 25, totalElements: 1 };

    expect(update.version).toBe(0);
    expect(page.content[0].scheduled).toBe(false);
  });

  it('a prévia de exclusão da conta aceita cópias antigas sem a contagem de transferências', () => {
    const old: AccountUsage = { canDelete: true, transactionCount: 0, invoicePaymentCount: 0, linkedCards: [], openingBalance: '0.00' };
    const current: AccountUsage = { ...old, transferCount: 2 };

    expect(old.transferCount).toBeUndefined();
    expect(current.transferCount).toBe(2);
  });

  it('descreve o painel administrativo como no contrato', () => {
    const status: SystemStatus = { maintenance: false, signupsOpen: true };
    const page: AdminUserPage = {
      content: [{ id: 1, email: 'ana@example.com', createdAt: '2026-11-10T15:00:00Z', role: 'USER', suspended: false, deletionPending: false }],
      page: 0,
      size: 25,
      totalElements: 1,
      counts: { active: 1, suspended: 0, deletionPending: 0, admin: 0 },
    };
    // `admin` e `notices` são opcionais: cópias antigas do perfil continuam válidas
    const profile: UserProfile = { id: 1, email: 'ana@example.com', createdAt: '2026-11-10T15:00:00Z' };

    expect(status.message).toBeUndefined();
    expect(page.content[0].role).toBe('USER');
    expect(profile.admin).toBeUndefined();
    expect(profile.notices).toBeUndefined();
  });

  it('expõe os 16 códigos de erro do painel', () => {
    expect(Object.values(ADMIN_ERROR_CODES)).toHaveLength(16);
    expect(ADMIN_ERROR_CODES.reauthFailed).toBe('REAUTH_FAILED');
    expect(ADMIN_ERROR_CODES.maintenance).toBe('MAINTENANCE');
  });

  it('descreve o aporte automático como opcional na meta', () => {
    const input: GoalAutoContributionInput = {
      accountId: 1,
      amount: '10.00',
      frequency: 'BIWEEKLY',
      startDate: '2026-12-15',
      active: true,
    };
    const schedule: GoalAutoContribution = {
      amount: input.amount,
      frequency: input.frequency,
      startDate: input.startDate,
      active: false,
      status: 'ACCOUNT_REMOVED',
      version: 0,
    };
    const old: Goal = {
      id: 1,
      name: 'Viagem',
      targetAmount: '100.00',
      currentAmount: '0.00',
      remainingAmount: '100.00',
      progressPercent: 0,
      icon: 'piggy',
      status: 'ACTIVE',
      externalAmount: '0.00',
      version: 0,
      createdAt: '2026-12-15T10:00:00Z',
    };

    expect(input.version).toBeUndefined();
    expect(schedule.accountId).toBeUndefined();
    expect(schedule.lastRun).toBeUndefined();
    expect(old.autoContribution).toBeUndefined();
  });

  it('descreve o aviso de aporte pulado como opcional no resumo de metas', () => {
    const skipped: GoalSkippedContribution = { goalId: 1, goalName: 'Viagem', count: 2, lastDate: '2026-12-01' };
    const dismiss: GoalSkippedDismissInput = { through: skipped.lastDate };
    const old: GoalsSummary = {
      activeCount: 0,
      totalTarget: '0.00',
      totalSaved: '0.00',
      totalRemaining: '0.00',
      overallProgressPercent: 0,
      items: [],
    };

    expect(dismiss.through).toBe('2026-12-01');
    expect(old.skippedContributions).toBeUndefined();
    expect({ ...old, skippedContributions: [skipped] }.skippedContributions).toHaveLength(1);
  });
});
