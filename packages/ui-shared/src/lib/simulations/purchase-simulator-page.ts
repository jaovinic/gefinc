import { Component, inject } from '@angular/core';
import { Viewport } from '../viewport/viewport';
import { PurchaseSimulator } from './purchase-simulator';

/** Tela dedicada do simulador "Posso comprar isso?". */
@Component({
  selector: 'gef-purchase-simulator-page',
  imports: [PurchaseSimulator],
  template: `
    <section class="space-y-4">
      <header class="space-y-1">
        <h1 class="text-title-lg font-bold">Posso comprar isso?</h1>
        <p class="text-body-base text-gefinc-muted">
          Simule o impacto de uma compra no limite do cartão, orçamento, fluxo de caixa e comprometimento de renda sem alterar seus dados.
        </p>
      </header>
      <gef-purchase-simulator [compact]="viewport.compact()" />
    </section>
  `,
})
export class PurchaseSimulatorPage {
  protected readonly viewport = inject(Viewport);
}
