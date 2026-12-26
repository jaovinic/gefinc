import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import { ADMIN_ERROR_CODES, Credentials, TokenResponse } from '@gefinc/core-models';
import { Observable, catchError, finalize, firstValueFrom, map, of, shareReplay, tap } from 'rxjs';
import { API_BASE_URL, CLIENT_KIND, LOGIN_REDIRECT, SESSION_ENDED, SessionEndReason } from './api.tokens';
import { SkippedContributionAlert } from './skipped-contribution-alert';
import { CurrentUser } from './current-user';
import { DraftService } from './draft.service';
import { ReferenceData } from './reference-data';
import { TokenStore } from './token-store';

/**
 * O servidor recusou a sessão (401, ou 403 de conta suspensa). Falta de rede, 429, 5xx e outros erros
 * não dizem nada sobre a sessão, que por isso é mantida.
 */
export function isSessionRefused(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    (error.status === 401 || (error.status === 403 && error.error?.code === ADMIN_ERROR_CODES.accountSuspended))
  );
}

@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);
  private readonly kind = inject(CLIENT_KIND);
  private readonly store = inject(TokenStore);
  private readonly drafts = inject(DraftService);
  private readonly currentUser = inject(CurrentUser);
  private readonly injector = inject(Injector);
  private readonly redirect = inject(LOGIN_REDIRECT, { optional: true });
  private readonly sessionEnded = inject(SESSION_ENDED, { optional: true });

  private refreshInFlight$: Observable<TokenResponse> | null = null;

  readonly authenticated = signal(false);

  /** Falha que impediu verificar a sessão na abertura; `null` quando há sessão ou o servidor a recusou. */
  readonly restoreError = signal<unknown>(null);

  /**
   * O perfil carregado indica administrador. É só conveniência de interface (mostrar o menu do
   * painel): a barreira de acesso é sempre do servidor, que lê o papel do banco a cada requisição.
   */
  readonly isAdmin = computed(() => this.currentUser.profile()?.admin === true);

  /** Restaura a sessão na abertura: token guardado (mobile) ou renovação pelo cookie (web). */
  async restore(): Promise<void> {
    if (this.store.accessToken() === null && this.store.refreshToken() === null && this.kind === 'mobile') {
      this.authenticated.set(false);
      return;
    }
    if (this.store.accessToken() !== null) {
      this.authenticated.set(true);
      this.restoreError.set(null);
      return;
    }
    try {
      await firstValueFrom(this.refresh());
    } catch (error) {
      this.authenticated.set(false);
      this.restoreError.set(isSessionRefused(error) ? null : error);
    }
  }

  login(credentials: Credentials): Observable<TokenResponse> {
    return this.http
      .post<TokenResponse>(`${this.base}/auth/login`, credentials, { headers: this.clientHeaders() })
      .pipe(
        tap((tokens) => {
          // Quem entra pode não ser quem estava antes: o perfil do atalho é buscado de novo.
          this.currentUser.clear();
          this.resetSessionAlerts();
          this.accept(tokens);
        }),
      );
  }

  /** Renova a sessão; várias chamadas simultâneas compartilham uma única renovação. */
  refresh(): Observable<TokenResponse> {
    if (this.refreshInFlight$ === null) {
      const refreshToken = this.store.refreshToken();
      const body = this.kind === 'mobile' && refreshToken !== null ? { refreshToken } : {};
      this.refreshInFlight$ = this.http
        .post<TokenResponse>(`${this.base}/auth/refresh`, body, { headers: this.clientHeaders() })
        .pipe(
          tap((tokens) => this.accept(tokens)),
          finalize(() => (this.refreshInFlight$ = null)),
          shareReplay({ bufferSize: 1, refCount: false }),
        );
    }
    return this.refreshInFlight$;
  }

  logout(): Observable<void> {
    const refreshToken = this.store.refreshToken();
    const body = this.kind === 'mobile' && refreshToken !== null ? { refreshToken } : null;
    return this.http.post<void>(`${this.base}/auth/logout`, body, { headers: this.clientHeaders() }).pipe(
      catchError(() => of(undefined)),
      map(() => undefined),
      tap(() => this.clearLocal('logout')),
    );
  }

  /** Encerra só a sessão local (a API já revogou os tokens, ex.: após pedir a exclusão da conta). */
  endLocalSession(): void {
    this.clearLocal('deleted');
  }

  /** A sessão se perdeu (renovação recusada): guarda os rascunhos e leva ao login. */
  expire(): void {
    this.drafts.snapshotAll();
    this.clearLocal('expired');
    this.redirect?.();
  }

  clientHeaders(): HttpHeaders {
    return this.kind === 'web' ? new HttpHeaders({ 'X-Client': 'web' }) : new HttpHeaders();
  }

  /** Passa a usar a sessão nova devolvida por uma troca de senha (a anterior deixou de valer). */
  adopt(tokens: TokenResponse): void {
    this.accept(tokens);
  }

  private accept(tokens: TokenResponse): void {
    void this.store.save({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
    this.authenticated.set(true);
    this.restoreError.set(null);
  }

  private clearLocal(reason: SessionEndReason): void {
    try {
      // Antes de apagar os tokens: o app ainda sabe de quem são os dados locais a limpar.
      void Promise.resolve(this.sessionEnded?.(reason)).catch(() => undefined);
    } catch {
      // Falha ao limpar dados locais não pode impedir de sair.
    }
    this.currentUser.clear();
    // Contas e categorias do usuário que saiu não podem aparecer para quem entrar em seguida.
    try {
      this.injector.get(ReferenceData).reset();
    } catch {
      // Idem: não impede de apagar os tokens e encerrar a sessão.
    }
    this.resetSessionAlerts();
    void this.store.clear();
    this.authenticated.set(false);
    this.restoreError.set(null);
  }

  /** O aviso do painel vale uma vez por sessão, e o de quem saiu não pode ficar na tela. */
  private resetSessionAlerts(): void {
    try {
      this.injector.get(SkippedContributionAlert).reset();
    } catch {
      // Um aviso não pode impedir de entrar ou sair.
    }
  }
}
