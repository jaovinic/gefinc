import { Injectable, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import type { GoalsSummary } from '@gefinc/core-models';
import { EMPTY, type Observable, catchError, filter, map, of, switchMap, take, tap } from 'rxjs';
import { APP_PATHS } from '../layout/app-paths';
import { SCREEN_COVERED } from './api.tokens';
import { GoalsApi } from './goals.api';
import { NoticeService } from './notice.service';

const ALERT_TOAST_MS = 12_000;

/**
 * Toast do painel do mês para o aporte automático pulado por falta de saldo: uma vez por sessão. O aviso em
 * si (com os detalhes e o "Descartar") fica na tela de Metas.
 */
@Injectable({ providedIn: 'root' })
export class SkippedContributionAlert {
  private readonly goals = inject(GoalsApi);
  private readonly notices = inject(NoticeService);
  private readonly router = inject(Router);
  private readonly paths = inject(APP_PATHS);
  private readonly covered = inject(SCREEN_COVERED, { optional: true });
  private readonly uncovered$: Observable<unknown> = this.covered
    ? toObservable(this.covered).pipe(
        filter((covered) => !covered),
        take(1),
      )
    : of(false);

  private toastId: number | null = null;
  /** Muda a cada entrada ou saída: a resposta pedida antes não vale para quem está agora. */
  private session = 0;

  /**
   * Chamado pelo painel ao abrir. Completa sem erro: a falha só deixa o toast para a próxima abertura. Quem
   * sai do painel antes da resposta cancela, e o toast não aparece em outra tela.
   */
  check(): Observable<unknown> {
    if (this.toastId !== null) {
      return EMPTY;
    }
    const session = this.session;
    return this.goals.list('ACTIVE').pipe(
      switchMap((summary: GoalsSummary) => this.uncovered$.pipe(map(() => summary))),
      tap((summary) => {
        if (session === this.session && this.toastId === null && summary.skippedContributions?.length) {
          this.show();
        }
      }),
      catchError(() => EMPTY),
    );
  }

  /** Fim ou troca de sessão: tira o toast da tela e volta a avisar. */
  reset(): void {
    this.session++;
    if (this.toastId !== null) {
      this.notices.dismissToast(this.toastId);
      this.toastId = null;
    }
  }

  private show(): void {
    this.toastId = this.notices.toast('Há aporte automático não realizado por falta de saldo.', {
      tone: 'warning',
      durationMs: ALERT_TOAST_MS,
      action: { label: 'Ver metas', run: () => void this.router.navigateByUrl(this.paths.goals ?? '/goals') },
    });
  }
}
