import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { calculateAnticipation, scheduleInstallments } from './installments';
import { sumMoney } from './money';

interface Vector {
  name: string;
  kind: 'card' | 'account';
  closingDay?: number;
  dueDay?: number;
  purchaseDate: string;
  firstDueDate?: string;
  total: string;
  count: number;
  expected: { number: number; amount: string; dueDate: string }[];
}

const fixtures = JSON.parse(
  readFileSync(resolve(__dirname, '../../../core-models/fixtures/installments.json'), 'utf-8'),
) as { installments: Vector[] };

describe('scheduleInstallments (vetores compartilhados com o backend)', () => {
  it('há vetores suficientes', () => {
    expect(fixtures.installments.length).toBeGreaterThanOrEqual(9);
  });

  it.each(fixtures.installments)('$name', (vector) => {
    const result = scheduleInstallments({
      closingDay: vector.kind === 'card' ? vector.closingDay : undefined,
      dueDay: vector.kind === 'card' ? vector.dueDay : undefined,
      purchaseDate: vector.purchaseDate,
      firstDueDate: vector.firstDueDate,
      total: vector.total,
      count: vector.count,
    });
    expect(result).toEqual(vector.expected);
    expect(sumMoney(result.map((i) => i.amount))).toBe(vector.total);
  });

  it('134,30 em 4x: a primeira parcela leva os 2 centavos de resto', () => {
    const result = scheduleInstallments({ purchaseDate: '2026-11-01', firstDueDate: '2026-11-10', total: '134.30', count: 4 });
    expect(result.map((i) => i.amount)).toEqual(['33.59', '33.57', '33.57', '33.57']);
  });

  it('recusa total menor que um centavo por parcela (0,01 em 3x)', () => {
    expect(() => scheduleInstallments({ purchaseDate: '2026-11-01', firstDueDate: '2026-11-10', total: '0.01', count: 3 })).toThrow();
  });

  it('recusa conta sem primeiro vencimento e quantidade inválida', () => {
    expect(() => scheduleInstallments({ purchaseDate: '2026-11-01', total: '100.00', count: 3 })).toThrow();
    expect(() => scheduleInstallments({ purchaseDate: '2026-11-01', firstDueDate: '2026-11-10', total: '100.00', count: 0 })).toThrow();
  });
});

describe('calculateAnticipation', () => {
  it('desconto zero preserva todos os valores', () => {
    const result = calculateAnticipation(['100.00', '100.00', '100.00'], '0.00');
    expect(result).toEqual({
      originalTotal: '300.00',
      discountAmount: '0.00',
      netTotal: '300.00',
      newAmounts: ['100.00', '100.00', '100.00'],
      discountPercent: 0,
    });
  });

  it('desconto exato dividido igualmente', () => {
    const result = calculateAnticipation(['100.00', '100.00', '100.00'], '30.00');
    expect(result).toEqual({
      originalTotal: '300.00',
      discountAmount: '30.00',
      netTotal: '270.00',
      newAmounts: ['90.00', '90.00', '90.00'],
      discountPercent: 10,
    });
  });

  it('desconto com resíduo aplica resto na primeira parcela e soma é exata', () => {
    const result = calculateAnticipation(['100.00', '100.00', '100.00'], '10.00');
    expect(result.newAmounts).toEqual(['96.66', '96.67', '96.67']);
    expect(sumMoney(result.newAmounts)).toBe('290.00');
    expect(result.netTotal).toBe('290.00');
    expect(result.discountPercent).toBe(3.33);
  });

  it('desconto proporcional em parcelas de valores diferentes', () => {
    const result = calculateAnticipation(['33.34', '33.33', '33.33'], '10.00');
    expect(result.newAmounts).toEqual(['30.00', '30.00', '30.00']);
    expect(result.netTotal).toBe('90.00');
    expect(result.discountPercent).toBe(10);
  });

  it('desconto máximo deixa R$ 0,01 em cada parcela', () => {
    const result = calculateAnticipation(['10.00', '20.00', '30.00'], '59.97');
    expect(result.newAmounts).toEqual(['0.01', '0.01', '0.01']);
    expect(result.netTotal).toBe('0.03');
  });

  it('primeira parcela pequena não cai abaixo de R$ 0,01 e redistribui déficit', () => {
    const result = calculateAnticipation(['0.01', '1.00', '1.00'], '1.00');
    expect(result.newAmounts).toEqual(['0.01', '0.49', '0.51']);
    expect(sumMoney(result.newAmounts)).toBe('1.01');
  });

  it('recusa lista vazia, desconto negativo ou excessivo', () => {
    expect(() => calculateAnticipation([], '0.00')).toThrow();
    expect(() => calculateAnticipation(['10.00'], '-0.01')).toThrow();
    expect(() => calculateAnticipation(['10.00', '10.00'], '19.99')).toThrow();
    expect(() => calculateAnticipation(['10.00', '10.00'], '20.00')).toThrow();
  });
});
