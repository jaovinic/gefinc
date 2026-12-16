import { allocateSplits, distributeSplitsAcrossInstallments, primarySplitCategoryId, remainingSplitAmount } from './splits';
import { sumMoney } from './money';

describe('splits', () => {
  it('aloca proporções exatas sem perda de centavos', () => {
    expect(allocateSplits(['60.00', '40.00'], '50.00')).toEqual(['30.00', '20.00']);
  });

  it('coloca o resíduo de centavos na primeira fatia de forma determinística (paridade com Java)', () => {
    const result = allocateSplits(['60.00', '40.00'], '33.34');
    expect(result).toEqual(['20.01', '13.33']);
    expect(sumMoney(result)).toBe('33.34');
  });

  it('preserva o piso mínimo de R$ 0,01 por fatia', () => {
    const result = allocateSplits(['99.99', '0.01'], '1.00');
    expect(result).toEqual(['0.99', '0.01']);
    expect(sumMoney(result)).toBe('1.00');
  });

  it('rejeita valor alvo menor que o mínimo para a quantidade de fatias', () => {
    expect(() => allocateSplits(['10.00', '10.00', '10.00'], '0.02')).toThrow();
  });

  it('rejeita menos de 2 fatias', () => {
    expect(() => allocateSplits(['10.00'], '10.00')).toThrow();
  });

  it('rateia fatias em compras parceladas somando exatamente cada parcela', () => {
    const installments = ['33.34', '33.33', '33.33'];
    const distributed = distributeSplitsAcrossInstallments(['60.00', '40.00'], installments);
    expect(distributed).toEqual([
      ['20.01', '13.33'],
      ['20.00', '13.33'],
      ['20.00', '13.33'],
    ]);
    distributed.forEach((slices, i) => {
      expect(sumMoney(slices)).toBe(installments[i]);
    });
  });

  it('calcula valor restante a alocar corretamente', () => {
    expect(remainingSplitAmount('100.00', ['60.00', '25.50'])).toBe('14.50');
    expect(remainingSplitAmount('100.00', ['60.00', '40.00'])).toBe('0.00');
    expect(remainingSplitAmount('100.00', ['60.00', '50.00'])).toBe('-10.00');
  });

  it('escolhe categoria principal pela maior fatia (e primeira em caso de empate)', () => {
    expect(
      primarySplitCategoryId([
        { categoryId: 10, amount: '30.00' },
        { categoryId: 20, amount: '70.00' },
      ]),
    ).toBe(20);
    expect(
      primarySplitCategoryId([
        { categoryId: 10, amount: '50.00' },
        { categoryId: 20, amount: '50.00' },
      ]),
    ).toBe(10);
  });
});
