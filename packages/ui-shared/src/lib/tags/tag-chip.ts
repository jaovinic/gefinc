import { Component, input, output } from '@angular/core';
import type { Tag } from '@gefinc/core-models';
import { Icon } from '../icons/icon';

/** Chip visual de uma tag com indicador de cor e remoção opcional. */
@Component({
  selector: 'gef-tag-chip',
  host: { class: 'inline-flex' },
  imports: [Icon],
  template: `
    <span
      class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-gefinc-border bg-gefinc-surface px-2.5 py-0.5 text-caption font-medium text-gefinc-text"
      data-testid="tag-chip"
    >
      <span class="h-2.5 w-2.5 shrink-0 rounded-full" [style.background]="tag().colorHex" aria-hidden="true"></span>
      <span class="truncate">{{ tag().name }}</span>
      @if (removable()) {
        <button
          type="button"
          class="-mr-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-gefinc-muted hover:bg-gefinc-border/50 hover:text-gefinc-text"
          [attr.aria-label]="'Remover tag ' + tag().name"
          [disabled]="disabled()"
          (click)="removed.emit(tag().id)"
        >
          <gef-icon name="close" [size]="12" />
        </button>
      }
    </span>
  `,
})
export class TagChip {
  readonly tag = input.required<Tag>();
  readonly removable = input(false);
  readonly disabled = input(false);
  readonly removed = output<number>();
}
