import { DOCUMENT } from '@angular/common';
import { Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AccountChip, Icon, Logo, NoticeService, Sheet } from '@gefinc/ui-shared';
import { filter, map } from 'rxjs';
import { LogoutAction } from '../core/logout';
import { OfflineBanner } from '../offline/offline-banner';
import { UpdateBanner } from '../pwa/update-banner';
import { MaintenanceBanner } from './maintenance-banner';

interface Tab {
  path: string;
  label: string;
  /** Nome do ícone no conjunto do GEFINC. */
  icon: string;
  exact: boolean;
}

/** A partir daqui só o rótulo da aba ativa fica visível (os demais continuam disponíveis a leitores de tela). */
const LARGE_TEXT_SCALE = 1.6;

const TABS: Tab[] = [
  { path: '/', label: 'Painel', exact: true, icon: 'dashboard' },
  { path: '/lancamentos', label: 'Lançamentos', exact: false, icon: 'list' },
  { path: '/faturas', label: 'Faturas', exact: false, icon: 'invoice' },
];

/** O item Mais ocupa a posição seguinte às abas. */
const MORE_INDEX = TABS.length;
/** A tela Mais e as alcançadas por ela: nelas o indicador fica sobre o item. Minha conta tem o atalho no cabeçalho. */
const MORE_PATHS = ['/mais', '/contas', '/fluxo-de-caixa', '/transferencias', '/categorias', '/configuracoes', '/simulador', '/alertas'];

/**
 * Casca da área autenticada do app: cabeçalho com a marca e o atalho Minha conta (respeitando a barra
 * de status), conteúdo rolável e a ilha de navegação flutuante (respeitando a barra de gestos). O último
 * item da ilha leva à tela Mais (contas, demais áreas, minha conta, configurações e sair). As telas entram como
 * rotas filhas; o lançamento rápido fica fora da casca, em tela cheia.
 */
@Component({
  selector: 'gef-mobile-shell',
  imports: [AccountChip, Icon, Logo, MaintenanceBanner, OfflineBanner, RouterOutlet, RouterLink, RouterLinkActive, Sheet, UpdateBanner],
  template: `
    <div class="gef-shell">
      <header class="gef-app-header">
        <gef-logo class="shrink-0" variant="full" [size]="28" />
        <div class="ml-auto flex min-w-0 items-center">
          <a
            routerLink="/alertas"
            class="relative inline-flex min-h-11 min-w-11 items-center justify-center"
            aria-label="Alertas"
            data-testid="alerts-bell"
          >
            <gef-icon name="bell" [size]="20" />
            @if (notices.unreadAlertsCount(); as count) {
              <span class="absolute right-0 top-0 inline-flex min-w-4 items-center justify-center rounded-full bg-gefinc-danger-fill px-1 text-micro font-bold leading-4 text-gefinc-on-accent" data-testid="alerts-badge">
                {{ count }}
              </span>
            }
          </a>
          <gef-account-chip class="-my-2 min-w-0" link="/minha-conta" />
        </div>
      </header>
      <gef-offline-banner />
      <gef-maintenance-banner />
      <gef-update-banner />
      <main class="gef-shell-main gef-page"><router-outlet /></main>
      <nav
        class="gef-tabbar"
        aria-label="Navegação principal"
        [style.--i]="shownIndex()"
        [attr.data-none]="activeIndex() < 0 ? '' : null"
        [attr.data-ready]="ready() ? '' : null"
        [attr.data-large-text]="largeText() ? '' : null"
      >
        <span class="gef-tab-glass" aria-hidden="true"></span>
        @for (tab of tabs; track tab.path; let i = $index) {
          <a
            class="gef-tab"
            [routerLink]="tab.path"
            routerLinkActive="gef-tab-active"
            ariaCurrentWhenActive="page"
            [routerLinkActiveOptions]="{ exact: tab.exact }"
            (isActiveChange)="onActive(i, $event)"
          >
            <gef-icon [name]="tab.icon" [size]="24" />
            <span class="gef-tab-label">{{ tab.label }}</span>
          </a>
        }
        <a
          class="gef-tab"
          routerLink="/mais"
          [class.gef-tab-active]="onMorePage()"
          [attr.aria-current]="moreCurrent()"
        >
          <gef-icon name="menu" [size]="24" />
          <span class="gef-tab-label">Mais</span>
        </a>
      </nav>
    </div>
    <gef-sheet heading="Operações não enviadas" [open]="logout.confirming()" (closed)="logout.cancel()">
      <p class="mb-4 text-body-base">
        Você tem {{ logout.pending() }} {{ logout.pending() === 1 ? 'operação' : 'operações' }} que ainda não {{ logout.pending() === 1 ? 'foi enviada' : 'foram enviadas' }}.
        Se sair agora, {{ logout.pending() === 1 ? 'ela será descartada' : 'elas serão descartadas' }}.
      </p>
      <div class="gef-sheet-actions flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="logout.cancel()">Voltar</button>
        <button type="button" class="gef-btn-danger sm:w-auto" (click)="logout.confirmDiscard()">Sair e descartar</button>
      </div>
    </gef-sheet>
  `,
})
export class MobileShell {
  protected readonly tabs = TABS;
  protected readonly notices = inject(NoticeService);
  protected readonly logout = inject(LogoutAction);
  private readonly router = inject(Router);

  /** Liga a transição só depois da primeira posição, para o indicador não deslizar desde a primeira aba na partida. */
  protected readonly ready = signal(false);
  /** Ajuste de fonte muito grande: o WebView impõe um piso ao tamanho da letra e o rótulo não cabe na aba. */
  protected readonly largeText = signal(false);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  private readonly path = computed(() => this.url().split(/[?#]/)[0]);
  protected readonly onMorePage = computed(() => MORE_PATHS.includes(this.path()));
  /** `page` na própria tela Mais; nas telas alcançadas por ela o item fica só marcado como atual. */
  protected readonly moreCurrent = computed(() => (this.path() === '/mais' ? 'page' : this.onMorePage() ? 'true' : null));
  /** Aba cujo link casa com a rota (`-1` quando nenhuma casa). */
  private readonly linkIndex = signal(-1);
  /** Item ativo da ilha (`-1` em rotas fora dela, como Minha conta): posição do indicador de vidro. */
  protected readonly activeIndex = computed(() => (this.linkIndex() >= 0 ? this.linkIndex() : this.onMorePage() ? MORE_INDEX : -1));
  /** Fora da ilha o indicador fica onde estava (some por opacidade), em vez de voltar à primeira aba. */
  protected readonly shownIndex = linkedSignal<number, number>({
    source: this.activeIndex,
    computation: (index, previous) => (index >= 0 ? index : (previous?.value ?? 0)),
  });

  /**
   * Escala de texto do sistema (ajuste de fonte do Android): o WebView a aplica ao `font-size` da raiz, então
   * `raiz / 16px` a revela. A ilha usa `--text-scale` para limitar o crescimento dos rótulos.
   */
  private publishTextScale(): void {
    const doc = inject(DOCUMENT);
    const root = doc.documentElement;
    const scale = parseFloat(doc.defaultView?.getComputedStyle(root).fontSize ?? '') / 16;
    const safe = Number.isFinite(scale) && scale > 0 ? Math.round(scale * 100) / 100 : 1;
    root.style.setProperty('--text-scale', String(safe));
    this.largeText.set(safe >= LARGE_TEXT_SCALE);
  }

  /** `isActiveChange` de cada aba: reaproveita o casamento de rotas do `routerLinkActive` (exato no Painel). */
  protected onActive(index: number, active: boolean): void {
    if (active) {
      this.linkIndex.set(index);
    } else if (this.linkIndex() === index) {
      this.linkIndex.set(-1);
    }
  }

  private armTransition(): void {
    const arm = () => this.ready.set(true);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(arm);
    } else {
      setTimeout(arm, 0);
    }
  }

  constructor() {
    this.publishTextScale();
    const armOnce = effect(() => {
      if (this.activeIndex() >= 0) {
        untracked(() => this.armTransition());
        armOnce.destroy();
      }
    });
  }
}
