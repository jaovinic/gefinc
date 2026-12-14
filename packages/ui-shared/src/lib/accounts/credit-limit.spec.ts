import type { Account } from '@gefinc/core-models';
import { creditLimitSummary, formatLimitPercent, projectCreditLimitAlert } from './credit-limit';

const baseCard = (overrides: Partial<Account> = {}): Account =>
  ({
    id: 10,
    name: 'Nubank',
    type: 'CREDIT_CARD',
    closingDay: 10,
    dueDay: 17,
    openingBalance: '0.00',
    includeInBalance: true,
    active: true,
    version: 0,
    creditLimit: '1000.00',
    usedLimit: '500.00',
    availableLimit: '500.00',
    ...overrides,
  }) as Account;

describe('credit-limit helpers', () => {
  it('retorna null quando o cartão não tem limite configurado', () => {
    expect(creditLimitSummary(null, '200.00', null)).toBeNull();
    expect(creditLimitSummary(undefined, '200.00', undefined)).toBeNull();
    expect(creditLimitSummary('0.00', '0.00', '0.00')).toBeNull();
  });

  it('calcula status OK, WARNING (>= 80%) e EXCEEDED (negativo)', () => {
    const ok = creditLimitSummary('1000.00', '400.00', '600.00');
    expect(ok?.status).toBe('OK');
    expect(ok?.usagePercent).toBe(40);
    expect(ok?.progressWidth).toBe(40);
    expect(ok?.exceeded).toBe(false);
    expect(ok?.exceededBy).toBeNull();

    const warn = creditLimitSummary('1000.00', '800.00', '200.00');
    expect(warn?.status).toBe('WARNING');
    expect(warn?.usagePercent).toBe(80);
    expect(warn?.progressWidth).toBe(80);
    expect(warn?.exceeded).toBe(false);

    const exceeded = creditLimitSummary('1000.00', '1250.00', '-250.00');
    expect(exceeded?.status).toBe('EXCEEDED');
    expect(exceeded?.usagePercent).toBe(125);
    expect(exceeded?.progressWidth).toBe(100);
    expect(exceeded?.exceeded).toBe(true);
    expect(exceeded?.exceededBy).toBe('250.00');
  });

  it('formata percentual com vírgula', () => {
    expect(formatLimitPercent(84.5)).toBe('84,5%');
  });

  it('não projeta alerta para conta fora de cartão, cartão sem limite ou uso abaixo de 80%', () => {
    expect(projectCreditLimitAlert(baseCard({ type: 'CHECKING' }), '900.00')).toBeNull();
    expect(projectCreditLimitAlert(baseCard({ creditLimit: undefined }), '900.00')).toBeNull();
    expect(projectCreditLimitAlert(baseCard({ usedLimit: '200.00', availableLimit: '800.00' }), '300.00')).toBeNull();
  });

  it('projeta WARNING quando compra leva uso para >= 80% e <= 100%', () => {
    const alert = projectCreditLimitAlert(baseCard({ usedLimit: '500.00', availableLimit: '500.00' }), '350.00');
    expect(alert).not.toBeNull();
    expect(alert?.status).toBe('WARNING');
    expect(alert?.availableBefore).toBe('500.00');
    expect(alert?.availableAfter).toBe('150.00');
    expect(alert?.projectedPercent).toBe(85);
  });

  it('projeta EXCEEDED quando compra ultrapassa o limite disponível', () => {
    const alert = projectCreditLimitAlert(baseCard({ usedLimit: '700.00', availableLimit: '300.00' }), '450.00');
    expect(alert).not.toBeNull();
    expect(alert?.status).toBe('EXCEEDED');
    expect(alert?.availableBefore).toBe('300.00');
    expect(alert?.availableAfter).toBe('-150.00');
    expect(alert?.projectedPercent).toBe(115);
  });
});
