import { Component, inject } from '@angular/core';
import type { HolderType } from '@gefinc/core-models';
import { HolderViewService } from '../api/holder-view.service';

interface Option {
  value: HolderType | null;
  label: string;
}

const OPTIONS: readonly Option[] = [
  { value: null, label: 'Todos' },
  { value: 'PF', label: 'PF' },
  { value: 'PJ', label: 'PJ' },
];

/** Seletor segmentado global (`Todos` | `PF` | `PJ`). Fica oculto quando o usuário só possui um titular. */
@Component({
  selector: 'gef-holder-switch',
  host: { '[class]': 'holderView.hasMultipleHolders() ? "block w-full sm:inline-block sm:w-auto" : "hidden"' },
  template: `
    @if (holderView.hasMultipleHolders()) {
      <div
        role="radiogroup"
        aria-label="Visão por titular"
        data-testid="holder-switch"
        class="grid min-h-11 w-full grid-cols-3 items-center rounded-lg border border-gefinc-border bg-(--glass-bg) p-1 text-caption font-semibold sm:inline-flex sm:w-auto"
      >
        @for (opt of options; track opt.label) {
          <button
            type="button"
            role="radio"
            [attr.aria-checked]="holderView.selected() === opt.value"
            [attr.data-holder-option]="opt.value ?? 'ALL'"
            (click)="holderView.set(opt.value)"
            class="flex min-h-9 items-center justify-center rounded-md px-3 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gefinc-focus"
            [class.bg-gefinc-primary-fill]="holderView.selected() === opt.value"
            [class.text-gefinc-on-accent]="holderView.selected() === opt.value"
            [class.text-gefinc-muted]="holderView.selected() !== opt.value"
            [class.hover:text-gefinc-text]="holderView.selected() !== opt.value"
          >
            {{ opt.label }}
          </button>
        }
      </div>
    }
  `,
})
export class HolderSwitch {
  protected readonly holderView = inject(HolderViewService);
  protected readonly options = OPTIONS;
}
