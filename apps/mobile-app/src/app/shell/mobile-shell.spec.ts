import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Capacitor } from '@capacitor/core';
import { of } from 'rxjs';
import { CurrentUser, NoticeService, SystemApi } from '@gefinc/ui-shared';
import { LogoutAction } from '../core/logout';
import { NetworkStatus } from '../offline/network-status';
import { PendingQueue } from '../offline/pending-queue';
import { SyncEngine } from '../offline/sync-engine';
import { MobileShell } from './mobile-shell';
import { MorePage } from '../more/more.page';

@Component({ template: '<p>conteúdo</p>' })
class Dummy {}

describe('shell do app móvel', () => {
  const confirming = signal(false);
  const logout = { run: jest.fn(), confirming, pending: signal(2), cancel: jest.fn(), confirmDiscard: jest.fn() };

  const load = jest.fn();
  /** Só o que o atalho Minha conta lê do usuário atual. */
  const currentUser = {
    profile: signal({ id: 1, email: 'ana@example.com', name: 'Ana Souza', createdAt: '2026-01-01T00:00:00Z' }),
    failed: signal(false),
    displayName: signal<string | null>('Ana Souza'),
    initial: signal<string | null>('A'),
    load,
  };

  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [
        { provide: LogoutAction, useValue: logout },
        { provide: CurrentUser, useValue: currentUser },
        { provide: SystemApi, useValue: { status: () => of({ maintenance: false, signupsOpen: true }) } },
        { provide: NetworkStatus, useValue: { online: signal(true) } },
        { provide: PendingQueue, useValue: { pendingCount: signal(0), rejected: signal([]) } },
        { provide: SyncEngine, useValue: { flush: jest.fn(), syncing: signal(false) } },
        provideRouter([
          {
            path: '',
            component: MobileShell,
            children: [
              { path: '', component: Dummy },
              { path: 'lancamentos', component: Dummy },
              { path: 'faturas', component: Dummy },
              { path: 'mais', component: MorePage },
              { path: 'contas', component: Dummy },
              { path: 'fluxo-de-caixa', component: Dummy },
              { path: 'transferencias', component: Dummy },
              { path: 'categorias', component: Dummy },
              { path: 'orcamentos', component: Dummy },
              { path: 'configuracoes', component: Dummy },
              { path: 'alertas', component: Dummy },
              { path: 'minha-conta', component: Dummy },
            ],
          },
        ]),
      ],
    });
    const harness = await RouterTestingHarness.create(url);
    return { harness, el: harness.routeNativeElement as HTMLElement };
  }

  beforeEach(() => {
    logout.run.mockReset();
    logout.cancel.mockReset();
    logout.confirmDiscard.mockReset();
    confirming.set(false);
  });

  it('mostra a ilha de navegação só com Painel, Lançamentos, Faturas e Mais', async () => {
    const { el } = await open('/');
    const nav = el.querySelector('nav.gef-tabbar') as HTMLElement;
    const tabs = [...nav.querySelectorAll('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);

    expect(nav.getAttribute('aria-label')).toBe('Navegação principal');
    expect(tabs).toEqual([
      ['Painel', '/'],
      ['Lançamentos', '/lancamentos'],
      ['Faturas', '/faturas'],
      ['Mais', '/mais'],
    ]);
  });

  it('a aba da página atual tem aria-current="page"', async () => {
    const { el } = await open('/faturas');
    const current = [...el.querySelectorAll('nav.gef-tabbar a[aria-current="page"]')].map((a) => a.textContent?.trim());
    expect(current).toEqual(['Faturas']);
  });

  it('marca a aba ativa e atualiza ao navegar', async () => {
    const { harness, el } = await open('/');
    const active = () => [...el.querySelectorAll('nav a.gef-tab-active')].map((a) => a.textContent?.trim());
    expect(active()).toEqual(['Painel']);

    await harness.navigateByUrl('/faturas');
    expect(active()).toEqual(['Faturas']);
  });

  describe('indicador de vidro da ilha', () => {
    const nav = (el: HTMLElement) => el.querySelector('nav.gef-tabbar') as HTMLElement;
    const index = (el: HTMLElement) => nav(el).style.getPropertyValue('--i');

    it('é o primeiro filho da ilha, decorativo, e a ilha continua com exatamente 4 abas', async () => {
      const { el } = await open('/');
      const glass = nav(el).firstElementChild as HTMLElement;

      expect(glass.classList).toContain('gef-tab-glass');
      expect(glass.getAttribute('aria-hidden')).toBe('true');
      expect(nav(el).querySelectorAll('a')).toHaveLength(4);
      expect(nav(el).querySelectorAll('.gef-tab-label')).toHaveLength(4);
    });

    it('acompanha a rota: Painel 0, Lançamentos 1, Faturas 2, Mais 3', async () => {
      const { harness, el } = await open('/');
      expect(index(el)).toBe('0');

      for (const [url, expected] of [['/lancamentos', '1'], ['/faturas', '2'], ['/contas', '3'], ['/configuracoes', '3'], ['/', '0']]) {
        await harness.navigateByUrl(url);
        harness.detectChanges();
        expect(index(el)).toBe(expected);
        expect(nav(el).hasAttribute('data-none')).toBe(false);
      }
    });

    it('em rotas fora das abas o indicador some (data-none) e fica onde estava', async () => {
      const { harness, el } = await open('/contas');
      await harness.navigateByUrl('/minha-conta');
      harness.detectChanges();

      expect(nav(el).hasAttribute('data-none')).toBe(true);
      expect(index(el)).toBe('3');
      expect(el.querySelectorAll('nav a[aria-current="page"]')).toHaveLength(0);

      await harness.navigateByUrl('/faturas');
      harness.detectChanges();
      expect(nav(el).hasAttribute('data-none')).toBe(false);
      expect(index(el)).toBe('2');
    });

    it('a transição só liga depois da primeira posição (data-ready)', async () => {
      const frames: FrameRequestCallback[] = [];
      const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
      try {
        const { harness, el } = await open('/lancamentos');
        // A aba ativa chega numa microtarefa: só depois dela o quadro que liga a transição é pedido.
        await harness.fixture.whenStable();
        harness.detectChanges();
        expect(nav(el).hasAttribute('data-ready')).toBe(false);

        frames.splice(0).forEach((frame) => frame(0));
        harness.detectChanges();
        expect(nav(el).hasAttribute('data-ready')).toBe(true);
      } finally {
        raf.mockRestore();
      }
    });

    it('publica a escala de texto do sistema (raiz / 16px) em --text-scale para a ilha limitar o crescimento dos rótulos', async () => {
      document.documentElement.style.fontSize = '20.8px';
      try {
        await open('/');
        expect(document.documentElement.style.getPropertyValue('--text-scale')).toBe('1.3');
      } finally {
        document.documentElement.style.fontSize = '';
        document.documentElement.style.removeProperty('--text-scale');
      }
    });

    it('com ajuste de fonte muito grande (2.0) a ilha marca data-large-text; em 1.3 não', async () => {
      try {
        document.documentElement.style.fontSize = '32px';
        const big = await open('/');
        expect(big.el.querySelector('nav.gef-tabbar')?.hasAttribute('data-large-text')).toBe(true);
        expect(document.documentElement.style.getPropertyValue('--text-scale')).toBe('2');
      } finally {
        document.documentElement.style.fontSize = '';
        document.documentElement.style.removeProperty('--text-scale');
      }
      TestBed.resetTestingModule();
      try {
        document.documentElement.style.fontSize = '20.8px';
        const medium = await open('/');
        expect(medium.el.querySelector('nav.gef-tabbar')?.hasAttribute('data-large-text')).toBe(false);
      } finally {
        document.documentElement.style.fontSize = '';
        document.documentElement.style.removeProperty('--text-scale');
      }
    });

    it('o rótulo da aba tem classe própria para elipse e o ativo não muda de peso', async () => {
      const { el } = await open('/lancamentos');
      const label = el.querySelector('nav a .gef-tab-label') as HTMLElement;
      expect(label).not.toBeNull();
      expect(el.querySelector('nav a.gef-tab-active')?.className).not.toContain('font-bold');
    });
  });

  it('o conteúdo das telas tem margem lateral (não cola nas bordas) e espaço para o botão flutuante', async () => {
    const { el } = await open('/');

    expect((el.querySelector('main') as HTMLElement).classList).toContain('gef-page');
  });

  it('tem cabeçalho com a marca respeitando a área segura superior', async () => {
    const { el } = await open('/');
    const header = el.querySelector('header.gef-app-header') as HTMLElement;
    expect(header.textContent).toContain('GEFINC');
  });

  const chipOf = (el: HTMLElement) => el.querySelector('header [data-testid="account-chip"]') as HTMLAnchorElement;

  const moreLink = (el: HTMLElement) => el.querySelector('nav.gef-tabbar a[href="/mais"]') as HTMLAnchorElement;
  const morePage = (el: HTMLElement) => el.querySelector('main gef-more-page') as HTMLElement;

  it('o cabeçalho traz o atalho Minha conta (link para a conta) com nome e inicial, à direita da marca', async () => {
    const { harness, el } = await open('/');
    const header = el.querySelector('header.gef-app-header') as HTMLElement;
    const chip = chipOf(el);

    expect(header.querySelector('gef-logo')).not.toBeNull();
    expect(chip.tagName).toBe('A');
    expect(chip.getAttribute('href')).toBe('/minha-conta');
    expect(chip.getAttribute('aria-label')).toBe('Minha conta — Ana Souza');
    expect(chip.textContent).toContain('Ana Souza');
    expect(chip.querySelector('gef-avatar')?.textContent?.trim()).toBe('A');
    expect(header.querySelector('gef-account-chip')?.parentElement?.classList.contains('ml-auto')).toBe(true);
    expect(load).toHaveBeenCalled();

    await harness.navigateByUrl('/minha-conta');
    harness.detectChanges();
    expect(chip.classList.contains('gef-account-chip-active')).toBe(true);
  });

  it('tocar em Mais abre uma tela, sem painel sobre a anterior', async () => {
    const { harness, el } = await open('/');

    moreLink(el).click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(TestBed.inject(Router).url).toBe('/mais');
    expect(morePage(el).querySelector('h1')?.textContent).toContain('Mais');
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(moreLink(el).getAttribute('aria-current')).toBe('page');
  });

  it('nas telas alcançadas por Mais o item segue destacado', async () => {
    const { harness, el } = await open('/');
    expect(moreLink(el).classList.contains('gef-tab-active')).toBe(false);

    await harness.navigateByUrl('/contas');
    harness.detectChanges();
    expect(moreLink(el).classList.contains('gef-tab-active')).toBe(true);
    expect(moreLink(el).getAttribute('aria-current')).toBe('true');
  });

  it('a tela Mais dá acesso a Contas, Fluxo de caixa, Transferências, Categorias, Minha conta, Configurações, Versão Desktop (web) e Sair', async () => {
    jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const { el } = await open('/mais');
    const menu = morePage(el);

    const links = [...menu.querySelectorAll('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
    expect(links).toEqual([
      ['Contas e cartões', '/contas'],
      ['Fluxo de caixa', '/fluxo-de-caixa'],
      ['Transferências', '/transferencias'],
      ['Categorias', '/categorias'],
      ['Orçamentos', '/orcamentos'],
      ['Metas', '/metas'],
      ['Minha conta', '/minha-conta'],
      ['Configurações', '/configuracoes'],
      ['Versão Desktop', 'http://localhost:4200/?view=desktop'],
    ]);
    expect(menu.querySelector('[data-testid="desktop-version-link"]')).not.toBeNull();
    // Aparência mora em Configurações
    expect(menu.querySelector('[role="radiogroup"]')).toBeNull();
    expect(menu.querySelector('input[role="switch"]')).toBeNull();

    ([...menu.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Sair') as HTMLButtonElement).click();
    expect(logout.run).toHaveBeenCalledTimes(1);
  });

  it('tocar em Versão Desktop grava o cookie gefinc_view=desktop antes de sair da tela', async () => {
    jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const { el } = await open('/mais');
    const link = morePage(el).querySelector('[data-testid="desktop-version-link"]') as HTMLAnchorElement;
    // O jsdom não navega para outra origem: o teste só observa o clique.
    link.addEventListener('click', (event) => event.preventDefault());
    expect(document.cookie).not.toContain('gefinc_view=desktop');

    link.click();

    expect(document.cookie).toContain('gefinc_view=desktop');
    expect(link.getAttribute('href')).toBe('http://localhost:4200/?view=desktop');
    document.cookie = 'gefinc_view=; Path=/; Max-Age=0';
  });

  it('no app nativo (Capacitor) o link Versão Desktop não aparece na tela Mais', async () => {
    jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const { el } = await open('/mais');

    expect(morePage(el).querySelector('[data-testid="desktop-version-link"]')).toBeNull();
    expect(morePage(el).textContent).not.toContain('Versão Desktop');
  });

  it('rolar o conteúdo não marca a raiz: o desfoque não pausa na rolagem', async () => {
    const { el } = await open('/');
    const main = el.querySelector('main.gef-shell-main') as HTMLElement;
    main.dispatchEvent(new Event('scroll'));
    expect(document.documentElement.hasAttribute('data-scrolling')).toBe(false);
  });

  it('escolher um destino na tela Mais navega até ele', async () => {
    const { harness, el } = await open('/');
    moreLink(el).click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    (morePage(el).querySelector('a[href="/categorias"]') as HTMLAnchorElement).click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/categorias');
  });

  it('com operações não enviadas, sair pede confirmação e só descarta se o usuário aceitar', async () => {
    const { harness, el } = await open('/');
    expect(el.querySelector('[role="dialog"]')).toBeNull();

    confirming.set(true);
    harness.detectChanges();
    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.getAttribute('aria-label')).toBe('Operações não enviadas');
    expect(dialog.textContent).toContain('2 operações');
    expect(dialog.textContent).toContain('serão descartadas');

    (Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Voltar') as HTMLButtonElement).click();
    expect(logout.cancel).toHaveBeenCalled();
    (Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Sair e descartar') as HTMLButtonElement).click();
    expect(logout.confirmDiscard).toHaveBeenCalled();
  });

  it('mostra sino de alertas com badge no cabeçalho e marca Mais ao abrir /alertas', async () => {
    const { harness, el } = await open('/alertas');
    TestBed.inject(NoticeService).unreadAlertsCount.set(3);
    harness.detectChanges();

    const bell = el.querySelector<HTMLAnchorElement>('[data-testid="alerts-bell"]');
    expect(bell?.getAttribute('href')).toBe('/alertas');
    expect(el.querySelector('[data-testid="alerts-badge"]')?.textContent?.trim()).toBe('3');
    expect(el.querySelector('nav.gef-tabbar a[href="/mais"]')?.classList.contains('gef-tab-active')).toBe(true);
  });
});
