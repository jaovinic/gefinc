import { messageFor, type ApiProblem } from '../api';

/**
 * Separa os erros do servidor entre os campos que a tela mostra e o alerta geral. Sem campo
 * correspondente, o alerta leva a primeira mensagem; senão o texto genérico do problema.
 */
export function fieldFeedback(
  problem: ApiProblem,
  visible: readonly string[],
  aliases: Readonly<Record<string, string>> = {},
): { fields: Record<string, string>; message: string } {
  const fields: Record<string, string> = {};
  let unmatched: string | null = null;
  for (const [field, message] of Object.entries(problem.fieldErrors)) {
    const target = aliases[field] ?? field;
    if (visible.includes(target)) {
      fields[target] ??= message;
    } else {
      unmatched ??= message;
    }
  }
  return { fields, message: unmatched ?? messageFor(problem) };
}
