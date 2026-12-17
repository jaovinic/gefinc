import { HttpErrorResponse } from '@angular/common/http';
import { ADMIN_ERROR_CODES, ERROR_CODES } from '@gefinc/core-models';

/** Erro da API já interpretado (corpo `problem+json` do contrato). */
export interface ApiProblem {
  status: number;
  code: string | null;
  detail: string | null;
  /** Erros por campo (`errors[].field` → mensagem). */
  fieldErrors: Record<string, string>;
  /** Membros de extensão do problema (ex.: `deletionDate`, `remainingBalance`). */
  extras: Record<string, unknown>;
}

export function toProblem(error: unknown): ApiProblem {
  if (!(error instanceof HttpErrorResponse)) {
    return { status: 0, code: null, detail: null, fieldErrors: {}, extras: {} };
  }
  const body = (error.error ?? {}) as Record<string, unknown>;
  const fieldErrors: Record<string, string> = {};
  if (Array.isArray(body['errors'])) {
    for (const item of body['errors'] as { field?: string; message?: string }[]) {
      if (item.field && item.message) {
        fieldErrors[item.field] = item.message;
      }
    }
  }
  return {
    status: error.status,
    code: typeof body['code'] === 'string' ? body['code'] : null,
    detail: typeof body['detail'] === 'string' ? body['detail'] : null,
    fieldErrors,
    extras: body,
  };
}

/** Falta de conexão (sem resposta do servidor ou sem dados salvos sem rede): a tela mostra o aviso de "Sem conexão". */
export function isOfflineProblem(problem: ApiProblem): boolean {
  return problem.status === 0;
}

/** Mensagem amigável em português para mostrar ao usuário. */
export function messageFor(problem: ApiProblem): string {
  if (problem.code === 'OFFLINE_NO_DATA') {
    return 'Sem conexão e sem dados salvos desta tela. Conecte-se à internet e tente de novo.';
  }
  if (problem.code === 'OFFLINE_REQUIRES_CONNECTION') {
    return 'Esta ação precisa de conexão com a internet. Conecte-se e tente de novo.';
  }
  if (problem.status === 0) {
    return 'Sem conexão com o servidor. Verifique sua internet e tente de novo.';
  }
  switch (problem.code) {
    case 'INVALID_CREDENTIALS':
      return 'E-mail ou senha incorretos.';
    case 'EMAIL_ALREADY_REGISTERED':
      return 'Este e-mail já está cadastrado.';
    case 'TOO_MANY_REQUESTS':
      return 'Muitas solicitações ou tentativas. Aguarde alguns minutos e tente novamente.';
    case ERROR_CODES.exportBusy:
      return 'O servidor está ocupado gerando outras exportações. Tente novamente em alguns segundos.';
    case ERROR_CODES.exportInProgress:
      return 'Você já tem uma exportação em andamento. Aguarde ela terminar e tente novamente.';
    case ERROR_CODES.invalidResetToken:
      return 'Este link é inválido, já foi usado ou expirou. Solicite um novo.';
    case ADMIN_ERROR_CODES.accountSuspended:
      // Nunca o motivo: o servidor não o envia e a tela só orienta procurar o suporte.
      return 'Conta suspensa. Procure o suporte.';
    case ADMIN_ERROR_CODES.adminDecisionLocked:
      return 'Esta decisão foi tomada pela administração e não pode ser desfeita por aqui. Procure o suporte.';
    case ADMIN_ERROR_CODES.mailDeliveryFailed:
      return problem.detail ?? 'Não foi possível enviar o e-mail de redefinição. Nada foi alterado; tente novamente.';
    case ADMIN_ERROR_CODES.accountNotUsable:
      return problem.detail ?? 'A conta está suspensa ou aguardando exclusão e não pode receber esta ação.';
    case ERROR_CODES.staleVersion:
      return 'Este registro foi alterado em outro dispositivo. Recarregue para ver a versão atual.';
    case ERROR_CODES.tagNameTaken:
      return 'Já existe uma tag com este nome.';
    case ADMIN_ERROR_CODES.maintenance:
      return (typeof problem.extras['message'] === 'string' && (problem.extras['message'] as string).trim().length > 0)
        ? (problem.extras['message'] as string)
        : (problem.detail ?? 'O sistema está em manutenção no momento. Tente novamente mais tarde.');
    case ADMIN_ERROR_CODES.signupsClosed:
      return 'Novos cadastros estão temporariamente encerrados.';
    case ADMIN_ERROR_CODES.invalidConfirmation:
      return problem.detail ?? 'Confirmação inválida.';
    default:
      break;
  }
  if (problem.status >= 500) {
    return 'Ocorreu um erro inesperado. Tente novamente em instantes.';
  }
  return problem.detail ?? 'Não foi possível concluir a operação.';
}
