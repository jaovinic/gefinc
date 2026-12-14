import { formatGoalPercent, goalPaceLabel, goalProgressWidth } from './goal-pace';

describe('goal-pace', () => {
  it('traduz todos os estados de ritmo para pt-BR', () => {
    expect(goalPaceLabel('AHEAD')).toBe('Adiantada');
    expect(goalPaceLabel('ON_TRACK')).toBe('No ritmo');
    expect(goalPaceLabel('BEHIND')).toBe('Atrasada');
    expect(goalPaceLabel('OVERDUE')).toBe('Prazo vencido');
    expect(goalPaceLabel('COMPLETED')).toBe('Alcançada');
  });

  it('limita a largura da barra entre 0 e 100', () => {
    expect(goalProgressWidth(-5)).toBe(0);
    expect(goalProgressWidth(0)).toBe(0);
    expect(goalProgressWidth(45.67)).toBe(45.7);
    expect(goalProgressWidth(135)).toBe(100);
    expect(goalProgressWidth(Number.NaN)).toBe(0);
  });

  it('formata o percentual em pt-BR sem casas decimais desnecessárias', () => {
    expect(formatGoalPercent(0)).toBe('0%');
    expect(formatGoalPercent(50)).toBe('50%');
    expect(formatGoalPercent(99.9)).toBe('99,9%');
    expect(formatGoalPercent(120)).toBe('120%');
  });
});
