import type { ApiProblem } from './problem';

/** Sem `crypto.randomUUID` (web fora de contexto seguro) o pedido sai sem o cabeçalho. */
export function newIdempotencyKey(): string | undefined {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : undefined;
}

/**
 * Resposta definitiva (4xx): a mesma chave repetiria o erro guardado. Sem resposta, com falha do servidor,
 * ainda em processamento ou recusado antes de chegar à operação (401, 429), o reenvio precisa da mesma
 * chave para não duplicar a operação.
 */
export function isDefinitiveRefusal(problem: ApiProblem): boolean {
  const refusedBeforeRunning = problem.status === 401 || problem.status === 429;
  return (
    problem.status >= 400 && problem.status < 500 && !refusedBeforeRunning && problem.code !== 'IDEMPOTENCY_IN_PROGRESS'
  );
}
