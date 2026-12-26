import { HttpInterceptorFn } from '@angular/common/http';
import { authInterceptor } from '@gefinc/ui-shared';
import { offlineInterceptor } from './offline/offline.interceptor';

/**
 * Ordem dos interceptors do app (e dos testes). O offline fica por fora do auth para enxergar também a falha
 * da renovação de sessão e cair na cópia local ou na fila.
 */
export const MOBILE_INTERCEPTORS: HttpInterceptorFn[] = [offlineInterceptor, authInterceptor];
