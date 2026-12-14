import type { CategoryBudgetItem } from '@gefinc/core-models';
import { budgetProgressWidth, budgetStatusLabel, formatUsagePercent, projectBudgetAlert } from './budget-status';

const baseItem = (overrides: Partial<CategoryBudgetItem> = {}): CategoryBudgetItem => ({
  categoryId: 10,
  categoryName: 'Alimentação',
  colorHex: '#10B981',
  limitAmount: '1000.00',
  spentAmount: '500.00',
  remainingAmount: '500.00',
  usagePercent: 50,
  status: 'OK',
  scope: 'DEFAULT',
  hasDefault: true,
  defaultLimitAmount: '1000.00',
  referenceMonth: null,
  ...overrides,
});

describe('budget-status helpers', () => {
  it('retorna rótulos em português para cada faixa', () => {
    expect(budgetStatusLabel('OK')).toBe('Normal');
    expect(budgetStatusLabel('WARNING')).toBe('Atenção');
    expect(budgetStatusLabel('EXCEEDED')).toBe('Estourado');
  });

  it('limita a largura da barra entre 0 e 100', () => {
    expect(budgetProgressWidth(-10)).toBe(0);
    expect(budgetProgressWidth(0)).toBe(0);
    expect(budgetProgressWidth(84.4)).toBe(84);
    expect(budgetProgressWidth(140)).toBe(100);
  });

  it('formata percentual com vírgula', () => {
    expect(formatUsagePercent(84.5)).toBe('84,5%');
  });

  it('não exibe alerta quando o consumo projetado permanece abaixo de 80%', () => {
    expect(projectBudgetAlert(baseItem(), '200.00')).toBeNull();
  });

  it('exibe WARNING quando o lançamento leva o consumo para >= 80% e < 100%', () => {
    const alert = projectBudgetAlert(baseItem({ spentAmount: '500.00' }), '350.00');
    expect(alert).not.toBeNull();
    expect(alert?.status).toBe('WARNING');
    expect(alert?.remainingAfter).toBe('150.00');
    expect(alert?.projectedPercent).toBe(85);
  });

  it('exibe EXCEEDED quando o lançamento atinge ou ultrapassa 100%', () => {
    const alert = projectBudgetAlert(baseItem({ spentAmount: '850.00' }), '250.00');
    expect(alert).not.toBeNull();
    expect(alert?.status).toBe('EXCEEDED');
    expect(alert?.remainingBefore).toBe('150.00');
    expect(alert?.remainingAfter).toBe('-100.00');
    expect(alert?.projectedPercent).toBe(110);
  });
});
