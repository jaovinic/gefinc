import { Component, OnInit, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ADMIN_ERROR_CODES } from '@gefinc/core-models';
import { SessionService } from '../../api/session.service';
import { ErrorView } from '../../state-views/state-views';
import { AuthCard } from '../auth-card';

type RestoreFailure = { status?: number; error?: { code?: string; detail?: string } } | null;

/**
 * Aviso mostrado quando a abertura não consegue verificar a sessão (sem rede ou servidor fora). Nada é
 * apagado: "Tentar novamente" (ou a volta da conexão) renova e devolve à tela pedida em `retorno`; se o
 * servidor recusar a sessão, o guard dessa tela leva ao login.
 */
@Component({
  selector: 'gef-session-check',
  imports: [AuthCard, ErrorView],
  host: { '(window:online)': 'retry()' },
  template: `
    <gef-auth-card heading="Não foi possível verificar sua sessão">
      <p class="text-center text-body-base text-gefinc-muted">Sua sessão foi mantida.</p>
      <gef-error [variant]="offline() ? 'offline' : 'error'" [message]="message()" [retrying]="busy()" (retry)="retry()" />
    </gef-auth-card>
  `,
})
export class SessionCheck implements OnInit {
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  /** Endereço pedido antes do aviso. */
  readonly retorno = input<string | string[]>();

  protected readonly busy = signal(false);
  // Guarda a última falha: no sucesso o aviso segue montado até a navegação e não pode mudar de cara.
  private readonly failure = linkedSignal<unknown, RestoreFailure>({
    source: () => this.session.restoreError(),
    computation: (error, previous) => (error as RestoreFailure) ?? previous?.value ?? null,
  });
  protected readonly offline = computed(() => this.failure()?.status === 0);
  protected readonly message = computed(() => {
    if (this.offline()) {
      return 'Verifique sua internet e tente de novo.';
    }
    const problem = this.failure()?.error;
    const maintenance = problem?.code === ADMIN_ERROR_CODES.maintenance || problem?.code === 'MAINTENANCE';
    return (maintenance && problem?.detail) || 'O servidor não respondeu.';
  });

  ngOnInit(): void {
    if (this.session.restoreError() === null) {
      void this.leave();
    }
  }

  protected async retry(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    try {
      await this.session.restore();
      if (this.session.restoreError() === null) {
        await this.leave();
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** Só endereços do próprio app: qualquer outro valor de `retorno` leva ao início. */
  private leave(): Promise<boolean> {
    const target = this.retorno();
    // Parâmetro repetido no endereço chega como lista.
    const internal =
      typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') && !target.startsWith('/session-check');
    return this.router.navigateByUrl(internal ? target : '/', { replaceUrl: true });
  }
}
