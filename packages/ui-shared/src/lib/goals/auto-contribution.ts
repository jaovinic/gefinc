import type { Goal, GoalAutoContribution, GoalFrequency } from '@gefinc/core-models';
import { isoToBR } from '@gefinc/utils';
import { serverTodayIso } from './server-today';

/** Textos do aporte automático, comuns ao cartão da meta, ao formulário e aos avisos de resultado. */

const FREQUENCY_LABELS: Readonly<Record<GoalFrequency, string>> = {
  DAILY: 'Diária',
  WEEKLY: 'Semanal',
  BIWEEKLY: 'A cada 15 dias',
  MONTHLY: 'Mensal',
};

export const FREQUENCY_OPTIONS = Object.entries(FREQUENCY_LABELS).map(([value, label]) => ({ value, label }));

export function frequencyLabel(frequency: GoalFrequency): string {
  return FREQUENCY_LABELS[frequency];
}

/** Sem saldo numa ocorrência de hoje que ainda vale (a agenda pode ter mudado depois da tentativa). */
function waitingForBalance(auto: GoalAutoContribution, today: string): boolean {
  return auto.lastRun?.result === 'INSUFFICIENT_BALANCE' && auto.lastRun.date === today && auto.nextOccurrence === today;
}

export interface AutoNotice {
  kind: 'no-balance' | 'paused' | 'account-inactive' | 'account-removed';
  icon: string;
  text: string;
}

/** Ligado, o automático volta sozinho quando a conta é reativada; pausado, só quando for religado. */
function inactiveAccountText(auto: GoalAutoContribution, accountName: string, goalActive: boolean): string {
  const inactive = `A conta ${accountName} está inativa`;
  if (!goalActive) {
    return `${inactive} e o aporte automático está desligado porque a meta não está ativa.`;
  }
  return auto.active
    ? `${inactive}: nada é aportado. Se ela for reativada, o automático volta sozinho; pause para evitar isso ou escolha outra conta em Editar.`
    : `${inactive} e o aporte automático está pausado. Reativar a conta não religa o automático: depois é preciso retomar. Você também pode escolher outra conta em Editar.`;
}

/** O que impede o aporte; `null` quando não há o que avisar. O dia já pulado é avisado no topo das Metas. */
export function autoContributionNotice(goal: Goal, accountName: string): AutoNotice | null {
  const auto = goal.autoContribution;
  if (!auto) {
    return null;
  }
  const active = goal.status === 'ACTIVE';
  switch (auto.status) {
    case 'ACCOUNT_REMOVED':
      return {
        kind: 'account-removed',
        icon: 'alert',
        text: `A conta deste aporte automático foi removida: ele está pausado.${active ? ' Escolha outra conta em Editar ou remova o automático.' : ''}`,
      };
    case 'ACCOUNT_INACTIVE':
      return { kind: 'account-inactive', icon: 'alert', text: inactiveAccountText(auto, accountName, active) };
    case 'PAUSED':
      return {
        kind: 'paused',
        icon: 'info',
        text: active
          ? 'Aporte automático pausado: nada é aportado até você retomar. Os resgates continuam indo para esta conta.'
          : 'Desligado porque a meta não está ativa. Reativar a meta não religa o aporte automático.',
      };
    case 'ACTIVE': {
      const today = serverTodayIso();
      if (waitingForBalance(auto, today)) {
        return {
          kind: 'no-balance',
          icon: 'clock',
          text: 'Sem saldo na conta hoje: tentaremos de hora em hora até o fim do dia. Se o saldo não chegar, o aporte de hoje é pulado.',
        };
      }
      return null;
    }
  }
}

/**
 * Resultado de salvar ou retomar. Um aporte executado hoje pode ser anterior ao envio (um por dia), então o
 * texto nunca diz que ele aconteceu "agora".
 */
export function autoSavedMessage(goal: Goal): string {
  const auto = goal.autoContribution;
  if (!auto) {
    return 'Aporte automático salvo.';
  }
  if (!auto.active) {
    return 'Aporte automático pausado.';
  }
  const today = serverTodayIso();
  if (waitingForBalance(auto, today)) {
    return 'Aporte automático salvo. Sem saldo hoje: tentaremos de hora em hora até o fim do dia.';
  }
  if (auto.lastRun?.result === 'EXECUTED' && auto.lastRun.date === today) {
    return 'Aporte automático salvo. O aporte de hoje já foi feito.';
  }
  return auto.nextOccurrence
    ? `Aporte automático salvo. Próximo aporte: ${isoToBR(auto.nextOccurrence)}.`
    : 'Aporte automático salvo.';
}
