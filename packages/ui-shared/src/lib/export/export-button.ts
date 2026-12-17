import { Component, input, signal } from '@angular/core';
import { Icon } from '../icons/icon';
import { Sheet } from '../layout/sheet';
import { type ExportContext, ExportSheet } from './export-sheet';

/** Botão "Exportar" e o painel com as opções de arquivo. */
@Component({
  selector: 'gef-export-button',
  imports: [ExportSheet, Icon, Sheet],
  host: { class: 'inline-flex' },
  template: `
    <button type="button" class="gef-btn-secondary flex shrink-0 items-center gap-2 whitespace-nowrap" data-testid="open-export-btn" (click)="open.set(true)">
      <gef-icon name="download" [size]="18" />Exportar
    </button>
    <gef-sheet heading="Exportar" [open]="open()" [dismissible]="!busy()" (closed)="open.set(false)">
      @if (open()) {
        <gef-export-sheet [context]="context()" (busyChange)="busy.set($event)" (done)="open.set(false)" />
      }
    </gef-sheet>
  `,
})
export class ExportButton {
  readonly context = input.required<ExportContext>();
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
}
