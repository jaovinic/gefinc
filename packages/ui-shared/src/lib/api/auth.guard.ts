import { inject } from '@angular/core';
import { CanActivateFn, RedirectCommand, Router } from '@angular/router';
import { SessionService } from './session.service';

/**
 * Só deixa passar quem tem sessão. Se ela não pôde ser verificada, mostra o aviso sem trocar o endereço
 * (recarregar tenta de novo a mesma tela); os demais vão para `/login`.
 */
export const authGuard: CanActivateFn = (_route, state) => {
  const session = inject(SessionService);
  if (session.authenticated()) {
    return true;
  }
  const router = inject(Router);
  if (session.restoreError() === null) {
    return router.createUrlTree(['/login']);
  }
  return new RedirectCommand(router.createUrlTree(['/session-check'], { queryParams: { retorno: state.url } }), {
    skipLocationChange: true,
  });
};
