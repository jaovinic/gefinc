import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Viewport } from '../viewport/viewport';
import { ActionMenu, type ActionMenuItem } from './action-menu';

const ITEMS: ActionMenuItem[] = [
  { id: 'pay', label: 'Pagar', icon: 'check', tone: 'primary' },
  { id: 'edit', label: 'Editar', icon: 'edit' },
  { id: 'disabled-item', label: 'Indisponível', disabled: true },
  { id: 'delete', label: 'Excluir', icon: 'trash', tone: 'danger' },
];

@Component({
  imports: [ActionMenu],
  template: `<gef-action-menu label="Ações para Mercado" heading="Mercado" [items]="items()" [unavailable]="unavailable()" (selected)="chosen.push($event)" />`,
})
class Host {
  readonly items = signal<ActionMenuItem[]>(ITEMS);
  readonly unavailable = signal(false);
  readonly chosen: string[] = [];
}

function setup(compact: boolean) {
  const viewportStub = { compact: signal(compact) };
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [{ provide: Viewport, useValue: viewportStub }],
  });
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}

describe('ActionMenu', () => {
  it('abre popover desktop, emite a ação escolhida e fecha ao selecionar', () => {
    const { fixture, host, el } = setup(false);
    const trigger = el.querySelector('button[aria-label="Ações para Mercado"]') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    trigger.click();
    fixture.detectChanges();

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = el.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).not.toBeNull();
    const menuItems = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(menuItems.map((b) => b.textContent?.trim())).toEqual(['Pagar', 'Editar', 'Indisponível', 'Excluir']);
    expect(menuItems[0].classList.contains('gef-menu-item-primary')).toBe(true);
    expect(menuItems[2].disabled).toBe(true);
    expect(menuItems[3].classList.contains('gef-menu-item-danger')).toBe(true);

    menuItems[1].click();
    fixture.detectChanges();

    expect(host.chosen).toEqual(['edit']);
    expect(el.querySelector('[role="menu"]')).toBeNull();
  });

  it('navega por teclado (ArrowDown, ArrowUp, Home, End) pulando desabilitados e fecha no Escape', () => {
    const { fixture, el } = setup(false);
    const trigger = el.querySelector('button[aria-label="Ações para Mercado"]') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();

    const menu = el.querySelector('[role="menu"]') as HTMLElement;
    const enabled = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
    enabled[0].focus();

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(enabled[1]);

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(enabled[2]); // pulou o item desabilitado

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(enabled[0]);

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(enabled[2]);

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(enabled[1]);

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(el.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('fecha ao clicar fora do menu desktop', () => {
    const { fixture, el } = setup(false);
    (el.querySelector('button[aria-label="Ações para Mercado"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[role="menu"]')).not.toBeNull();

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[role="menu"]')).toBeNull();
  });

  it('em modo compacto abre as ações em gef-sheet e emite ao tocar', () => {
    const { fixture, host, el } = setup(true);
    const trigger = el.querySelector('button[aria-label="Ações para Mercado"]') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');

    trigger.click();
    fixture.detectChanges();

    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-label')).toBe('Mercado');

    const deleteBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (b) => b.textContent?.trim() === 'Excluir',
    ) as HTMLButtonElement;
    deleteBtn.click();
    fixture.detectChanges();

    expect(host.chosen).toEqual(['delete']);
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('indisponível, o gatilho segue focável, mas não abre o menu', () => {
    const { fixture, host, el } = setup(false);
    const trigger = el.querySelector('button[aria-label="Ações para Mercado"]') as HTMLButtonElement;
    host.unavailable.set(true);
    fixture.detectChanges();
    trigger.click();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();

    expect(trigger.disabled).toBe(false);
    expect(el.querySelector('[role="menu"]')).toBeNull();
  });

  it.each([
    ['desktop', false],
    ['compacto', true],
  ])('no %s, o foco já está no gatilho quando a escolha é emitida (quem abrir um painel devolve o foco a ele)', (_name, compact) => {
    const { fixture, host, el } = setup(compact);
    const trigger = el.querySelector('button[aria-label="Ações para Mercado"]') as HTMLButtonElement;
    let focused: Element | null = null;
    host.chosen.push = (id: string) => {
      focused = document.activeElement;
      return Array.prototype.push.call(host.chosen, id);
    };
    trigger.click();
    fixture.detectChanges();

    const item = el.querySelector('[role="menuitem"]') as HTMLButtonElement;
    item.focus();
    item.click();

    expect(focused).toBe(trigger);
  });
});
