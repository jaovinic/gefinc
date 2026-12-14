import type { GoalPaceStatus } from '@gefinc/core-models';

/** Rótulo legível do ritmo de progresso de uma meta com prazo. */
export function goalPaceLabel(pace: GoalPaceStatus): string {
  switch (pace) {
    case 'AHEAD':
      return 'Adiantada';
    case 'ON_TRACK':
      return 'No ritmo';
    case 'BEHIND':
      return 'Atrasada';
    case 'OVERDUE':
      return 'Prazo vencido';
    case 'COMPLETED':
      return 'Alcançada';
  }
}

/** Largura da barra de progresso em percentual, limitada entre 0 e 100. */
export function goalProgressWidth(progressPercent: number): number {
  if (!Number.isFinite(progressPercent) || progressPercent <= 0) {
    return 0;
  }
  return Math.min(100, Math.round(progressPercent * 10) / 10);
}

/** Formata o percentual de progresso em pt-BR (ex: `45,5%` ou `100%`). */
export function formatGoalPercent(progressPercent: number): string {
  if (!Number.isFinite(progressPercent) || progressPercent <= 0) {
    return '0%';
  }
  const rounded = Math.round(progressPercent * 10) / 10;
  return `${rounded.toLocaleString('pt-BR', { minimumFractionDigits: rounded % 1 === 0 ? 0 : 1, maximumFractionDigits: 1 })}%`;
}
