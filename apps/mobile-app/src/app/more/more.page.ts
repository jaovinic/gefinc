import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { Icon, NAV_ITEMS, setDesktopViewPreference } from '@gefinc/ui-shared';
import { environment } from '../../environments/environment';
import { LogoutAction } from '../core/logout';

/**
 * Tela Mais (último item da ilha de navegação): contas, as demais áreas que não cabem na ilha (fluxo de
 * caixa, transferências, categorias), minha conta, as configurações do app e a saída da conta.
 */
@Component({
  selector: 'gef-more-page',
  host: { class: 'block' },
  imports: [Icon, RouterLink],
  template: `
    <section class="mx-auto max-w-2xl space-y-4">
      <h1 class="text-title-lg font-bold">Mais</h1>
      <nav class="space-y-3" aria-label="Mais opções">
        @for (item of items; track item.app) {
          <a class="gef-more-item gap-3" [routerLink]="item.app">
            <span class="gef-account-tile text-gefinc-primary"><gef-icon [name]="item.icon" [size]="18" /></span>
            <span class="flex-1">{{ item.label }}</span>
            <gef-icon name="chevron-right" class="text-gefinc-muted" [size]="18" />
          </a>
        }
        @if (isWeb) {
          <a class="gef-more-item gap-3" [href]="desktopUrl" data-testid="desktop-version-link" (click)="rememberDesktop()">
            <span class="gef-account-tile text-gefinc-primary"><gef-icon name="monitor" [size]="18" /></span>
            <span class="flex-1">Versão Desktop</span>
            <gef-icon name="chevron-right" class="text-gefinc-muted" [size]="18" />
          </a>
        }
      </nav>
      <button type="button" class="gef-btn-secondary mt-4 flex w-full items-center justify-center gap-2" (click)="logout.run()">
        <gef-icon name="logout" [size]="18" />Sair
      </button>
    </section>
  `,
})
export class MorePage {
  protected readonly logout = inject(LogoutAction);
  /** Áreas fora da ilha de navegação, na ordem em que aparecem; Configurações só existe no app. */
  protected readonly items: { app: string; label: string; icon: string }[] = [
    ...['accounts', 'cashflow', 'transfers', 'categories', 'budgets', 'goals', 'settings'].flatMap((key) => NAV_ITEMS.filter((i) => i.key === key)),
    { app: '/configuracoes', label: 'Configurações', icon: 'settings' },
  ];
  /** Só no navegador web: o app nativo (Android/iOS) nunca exibe troca para versão desktop. */
  protected readonly isWeb = !Capacitor.isNativePlatform();
  protected readonly desktopUrl = `${environment.desktopUrl}/?view=desktop`;

  protected rememberDesktop(): void {
    setDesktopViewPreference();
  }
}
