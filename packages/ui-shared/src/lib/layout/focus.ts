/** Devolve o foco a `target` só se ele se perdeu (o elemento que o tinha saiu da tela), sem rolar a página. */
export function focusIfLost(target: HTMLElement | null | undefined): void {
  if (document.activeElement && document.activeElement !== document.body) {
    return;
  }
  target?.focus({ preventScroll: true });
}
