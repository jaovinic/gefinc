import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Icon } from '../icons/icon';
import { Sheet } from '../layout/sheet';
import { Viewport } from '../viewport/viewport';

export interface ActionMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly tone?: 'default' | 'primary' | 'danger';
  readonly disabled?: boolean;
}

let nextId = 0;

/** Fecha o menu popover desktop atualmente aberto (apenas um por vez). */
let closeActiveDesktopMenu: (() => void) | null = null;

const VIEWPORT_MARGIN = 8;
const POPOVER_GAP = 6;

/**
 * Menu consolidado de ações por item: em telas compactas abre num `gef-sheet` (foco preso,
 * Escape, toque no fundo e botão Voltar do Android); no desktop abre num popover `fixed`
 * ancorado ao gatilho (sem ser cortado por `overflow-x-auto`), com navegação por teclado.
 */
@Component({
  selector: 'gef-action-menu',
  host: { class: 'inline-block shrink-0' },
  imports: [Icon, Sheet],
  template: `
    <button
      #trigger
      type="button"
      class="gef-btn-sm min-w-11 px-2.5"
      [attr.aria-label]="label()"
      [attr.aria-disabled]="unavailable() || null"
      [class.opacity-50]="unavailable()"
      [class.cursor-not-allowed]="unavailable()"
      [attr.aria-haspopup]="viewport.compact() ? 'dialog' : 'menu'"
      [attr.aria-expanded]="opened()"
      [attr.aria-controls]="opened() && !viewport.compact() ? menuId : null"
      [disabled]="disabled() || items().length === 0"
      (click)="toggle()"
      (keydown)="onTriggerKeydown($event)"
    >
      <gef-icon name="more" [size]="18" />
    </button>

    @if (viewport.compact()) {
      <gef-sheet [heading]="heading()" [open]="opened()" (closed)="close()">
        @if (opened()) {
          <div role="menu" [attr.aria-label]="label()" class="mt-2 space-y-1">
            @for (item of items(); track item.id) {
              <button
                type="button"
                role="menuitem"
                class="gef-menu-item"
                [class.gef-menu-item-primary]="item.tone === 'primary'"
                [class.gef-menu-item-danger]="item.tone === 'danger'"
                [disabled]="!!item.disabled"
                (click)="choose(item)"
              >
                @if (item.icon) {
                  <gef-icon class="shrink-0" [name]="item.icon" [size]="18" />
                }
                <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
              </button>
            }
          </div>
        }
      </gef-sheet>
    } @else if (opened()) {
      <div
        #menu
        [id]="menuId"
        role="menu"
        tabindex="-1"
        [attr.aria-label]="label()"
        class="gef-menu"
        [style.top.px]="pos().top"
        [style.left.px]="pos().left"
        (keydown)="onMenuKeydown($event)"
      >
        @for (item of items(); track item.id) {
          <button
            type="button"
            role="menuitem"
            class="gef-menu-item"
            [class.gef-menu-item-primary]="item.tone === 'primary'"
            [class.gef-menu-item-danger]="item.tone === 'danger'"
            [disabled]="!!item.disabled"
            (click)="choose(item)"
          >
            @if (item.icon) {
              <gef-icon class="shrink-0" [name]="item.icon" [size]="16" />
            }
            <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
          </button>
        }
      </div>
    }
  `,
})
export class ActionMenu {
  /** Nome acessível do botão de abertura e do menu (ex.: "Ações para Mercado"). */
  readonly label = input.required<string>();
  /** Título exibido no painel inferior em telas compactas. */
  readonly heading = input('Ações');
  readonly items = input.required<readonly ActionMenuItem[]>();
  readonly disabled = input(false);
  /** Indisponível por um instante: o gatilho não abre o menu, mas continua focável (um painel pode devolver o foco a ele). */
  readonly unavailable = input(false);
  readonly selected = output<string>();

  protected readonly viewport = inject(Viewport);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly menuId = `gef-action-menu-${nextId++}`;
  protected readonly opened = signal(false);
  protected readonly pos = signal<{ top: number; left: number }>({ top: 0, left: 0 });

  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly menu = viewChild<ElementRef<HTMLElement>>('menu');
  private cleanupListeners: (() => void) | null = null;
  private readonly closeSelf = () => this.close(false);

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.detachDesktopListeners();
      if (closeActiveDesktopMenu === this.closeSelf) {
        closeActiveDesktopMenu = null;
      }
    });
  }

  protected toggle(): void {
    if (this.opened()) {
      this.close(false);
    } else {
      this.open('first');
    }
  }

  protected onTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.open('first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.open('last');
    }
  }

  protected choose(item: ActionMenuItem): void {
    if (item.disabled) {
      return;
    }
    // O foco volta ao gatilho antes de emitir: quem abrir um painel a partir da ação o devolve a ele ao fechar.
    this.close(true);
    this.selected.emit(item.id);
  }

  protected close(restoreFocus = false): void {
    if (!this.opened()) {
      return;
    }
    this.opened.set(false);
    this.detachDesktopListeners();
    if (closeActiveDesktopMenu === this.closeSelf) {
      closeActiveDesktopMenu = null;
    }
    if (restoreFocus) {
      this.trigger()?.nativeElement.focus();
    }
  }

  protected onMenuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close(true);
      return;
    }
    if (event.key === 'Tab') {
      this.close(false);
      return;
    }
    const items = this.enabledMenuItems();
    if (items.length === 0) {
      return;
    }
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(current + 1 + items.length) % items.length].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(current - 1 + items.length) % items.length].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1].focus();
    }
  }

  private open(focusTarget: 'first' | 'last'): void {
    if (this.disabled() || this.unavailable() || this.items().length === 0) {
      return;
    }
    if (this.viewport.compact()) {
      this.opened.set(true);
      return;
    }
    if (closeActiveDesktopMenu && closeActiveDesktopMenu !== this.closeSelf) {
      closeActiveDesktopMenu();
    }
    closeActiveDesktopMenu = this.closeSelf;
    this.positionPopover(220, this.items().length * 44 + 12);
    this.opened.set(true);
    this.attachDesktopListeners();
    afterNextRender(
      () => {
        const menuEl = this.menu()?.nativeElement;
        if (menuEl) {
          this.positionPopover(menuEl.offsetWidth || 220, menuEl.offsetHeight || this.items().length * 44 + 12);
        }
        const items = this.enabledMenuItems();
        if (items.length > 0) {
          (focusTarget === 'last' ? items[items.length - 1] : items[0]).focus({ preventScroll: true });
        }
      },
      { injector: this.injector },
    );
  }

  private positionPopover(menuWidth: number, menuHeight: number): void {
    const triggerEl = this.trigger()?.nativeElement;
    if (!triggerEl) {
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.right - menuWidth;
    if (left + menuWidth > vw - VIEWPORT_MARGIN) {
      left = vw - menuWidth - VIEWPORT_MARGIN;
    }
    if (left < VIEWPORT_MARGIN) {
      left = VIEWPORT_MARGIN;
    }

    const belowTop = rect.bottom + POPOVER_GAP;
    const fitsBelow = belowTop + menuHeight <= vh - VIEWPORT_MARGIN;
    const aboveTop = rect.top - menuHeight - POPOVER_GAP;
    let top = fitsBelow || aboveTop < VIEWPORT_MARGIN ? belowTop : aboveTop;
    if (top + menuHeight > vh - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, vh - menuHeight - VIEWPORT_MARGIN);
    }
    this.pos.set({ top: Math.round(top), left: Math.round(left) });
  }

  private enabledMenuItems(): HTMLButtonElement[] {
    const menuEl = this.menu()?.nativeElement;
    if (!menuEl) {
      return [];
    }
    return Array.from(menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
  }

  private attachDesktopListeners(): void {
    this.detachDesktopListeners();
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null;
      const triggerEl = this.trigger()?.nativeElement;
      const menuEl = this.menu()?.nativeElement;
      if (target && (triggerEl?.contains(target) || menuEl?.contains(target))) {
        return;
      }
      this.close(false);
    };
    const onScrollOrResize = () => this.close(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    // Anexa scroll/resize após o próximo quadro para não fechar com o scrollIntoView do próprio clique no gatilho.
    let scrollAttached = false;
    const rafId = window.requestAnimationFrame(() => {
      if (!this.opened()) {
        return;
      }
      scrollAttached = true;
      window.addEventListener('scroll', onScrollOrResize, true);
      window.addEventListener('resize', onScrollOrResize);
    });
    this.cleanupListeners = () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('pointerdown', onPointerDown, true);
      if (scrollAttached) {
        window.removeEventListener('scroll', onScrollOrResize, true);
        window.removeEventListener('resize', onScrollOrResize);
      }
    };
  }

  private detachDesktopListeners(): void {
    this.cleanupListeners?.();
    this.cleanupListeners = null;
  }
}
