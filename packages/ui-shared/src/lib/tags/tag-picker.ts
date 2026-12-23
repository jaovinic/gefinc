import { Component, computed, forwardRef, inject, input, signal } from '@angular/core';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';
import type { Tag } from '@gefinc/core-models';
import { ReferenceData, TagsApi, isOfflineProblem, messageFor, toProblem } from '../api';
import { CATEGORY_COLORS } from '../color-swatch/color-swatch';
import { Icon } from '../icons/icon';
import { TagChip } from './tag-chip';

let nextPickerId = 0;

const MAX_TAGS = 20;

/**
 * Seletor múltiplo de tags com chips, busca case-insensitive e criação inline.
 * Quando `allowCreate` está ligado e o app está offline, avisa que criar exige conexão,
 * mas continua permitindo selecionar tags já em cache.
 */
@Component({
  selector: 'gef-tag-picker',
  host: { class: 'block' },
  imports: [FormsModule, Icon, TagChip],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => TagPicker), multi: true }],
  template: `
    <div class="space-y-2">
      @if (label()) {
        <label class="gef-label" [for]="inputId">{{ label() }}</label>
      }
      @if (selectedTags().length > 0) {
        <div class="flex flex-wrap gap-1.5" role="list" aria-label="Tags selecionadas">
          @for (tag of selectedTags(); track tag.id) {
            <gef-tag-chip role="listitem" [tag]="tag" [removable]="!disabled()" [disabled]="disabled()" (removed)="remove($event)" />
          }
        </div>
      }
      <div class="relative">
        <input
          [id]="inputId"
          type="text"
          class="gef-input"
          maxlength="50"
          autocomplete="off"
          [placeholder]="placeholder()"
          [disabled]="disabled()"
          [attr.aria-label]="label() || placeholder()"
          [ngModel]="query()"
          [ngModelOptions]="{ standalone: true }"
          (ngModelChange)="onQuery($event)"
          (focus)="open.set(true)"
          (blur)="onBlur()"
          (keydown.enter)="onEnter($event)"
          (keydown.escape)="onEscape($event)"
        />
        @if (listVisible()) {
          <div
            class="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-gefinc-border bg-gefinc-surface p-1 shadow-lg"
            role="listbox"
            [attr.aria-label]="label() || 'Tags disponíveis'"
          >
            @for (tag of suggestions(); track tag.id) {
              <button
                type="button"
                role="option"
                aria-selected="false"
                class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-base hover:bg-gefinc-border/40"
                (mousedown)="$event.preventDefault()"
                (click)="select(tag.id)"
              >
                <span class="h-3 w-3 shrink-0 rounded-full" [style.background]="tag.colorHex" aria-hidden="true"></span>
                <span class="truncate">{{ tag.name }}</span>
              </button>
            }
            @if (canCreateInline()) {
              <button
                type="button"
                class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-base font-medium text-gefinc-primary hover:bg-gefinc-border/40 disabled:opacity-50"
                data-testid="tag-picker-create"
                [disabled]="creating() || offline()"
                (mousedown)="$event.preventDefault()"
                (click)="createInline()"
              >
                <gef-icon name="plus" [size]="16" />
                <span class="truncate">
                  @if (offline()) {
                    Criar "{{ trimmedQuery() }}" (requer conexão)
                  } @else if (creating()) {
                    Criando "{{ trimmedQuery() }}"…
                  } @else {
                    Criar tag "{{ trimmedQuery() }}"
                  }
                </span>
              </button>
            }
          </div>
        }
      </div>
      @if (error(); as text) {
        <p class="gef-field-error" role="alert">{{ text }}</p>
      }
      @if (offline() && allowCreate() && trimmedQuery().length > 0 && canCreateInline()) {
        <p class="text-caption text-gefinc-muted" data-testid="tag-picker-offline-hint">
          Sem conexão: você pode selecionar tags já salvas; criar novas tags exige conexão.
        </p>
      }
    </div>
  `,
})
export class TagPicker implements ControlValueAccessor {
  private readonly reference = inject(ReferenceData);
  private readonly tagsApi = inject(TagsApi);

  readonly label = input('Tags');
  readonly placeholder = input('Buscar ou adicionar tag…');
  readonly allowCreate = input(true);
  readonly offline = input(false);
  readonly maxTags = input(MAX_TAGS);

  protected readonly inputId = `gef-tag-picker-${nextPickerId++}`;
  protected readonly selectedIds = signal<number[]>([]);
  protected readonly query = signal('');
  protected readonly open = signal(false);
  protected readonly disabled = signal(false);
  protected readonly creating = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly trimmedQuery = computed(() => this.query().trim());

  protected readonly selectedTags = computed<Tag[]>(() => {
    const byId = new Map(this.reference.tags().map((t) => [t.id, t]));
    return this.selectedIds()
      .map((id) => byId.get(id))
      .filter((t): t is Tag => t !== undefined);
  });

  protected readonly suggestions = computed<Tag[]>(() => {
    const selected = new Set(this.selectedIds());
    const q = this.trimmedQuery().toLowerCase();
    return this.reference
      .tags()
      .filter((t) => !selected.has(t.id) && (q.length === 0 || t.name.toLowerCase().includes(q)))
      .slice(0, 12);
  });

  protected readonly canCreateInline = computed(() => {
    if (!this.allowCreate()) {
      return false;
    }
    const q = this.trimmedQuery();
    if (q.length === 0 || q.length > 50 || this.selectedIds().length >= this.maxTags()) {
      return false;
    }
    const lower = q.toLowerCase();
    return !this.reference.tags().some((t) => t.name.toLowerCase() === lower);
  });

  protected readonly listVisible = computed(
    () => this.open() && !this.disabled() && (this.suggestions().length > 0 || this.canCreateInline()),
  );

  private onChange: (value: number[]) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  writeValue(value: number[] | null | undefined): void {
    this.selectedIds.set(Array.isArray(value) ? [...new Set(value)] : []);
  }

  registerOnChange(fn: (value: number[]) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  protected onQuery(value: string): void {
    this.query.set(value);
    this.error.set(null);
    this.open.set(true);
  }

  protected onBlur(): void {
    this.onTouched();
    this.open.set(false);
  }

  /** Com a lista aberta, o Escape é só dela; sem lista, ele sobe e fecha o painel que contém o campo. */
  protected onEscape(event: Event): void {
    if (this.listVisible()) {
      event.preventDefault();
      event.stopPropagation();
      this.open.set(false);
    }
  }

  protected onEnter(event: Event): void {
    event.preventDefault();
    const first = this.suggestions()[0];
    if (first && this.trimmedQuery().length > 0 && first.name.toLowerCase() === this.trimmedQuery().toLowerCase()) {
      this.select(first.id);
      return;
    }
    if (this.canCreateInline() && !this.offline()) {
      this.createInline();
      return;
    }
    if (first) {
      this.select(first.id);
    }
  }

  protected select(id: number): void {
    if (this.disabled() || this.selectedIds().includes(id)) {
      return;
    }
    if (this.selectedIds().length >= this.maxTags()) {
      this.error.set(`No máximo ${this.maxTags()} tags por lançamento.`);
      return;
    }
    const next = [...this.selectedIds(), id];
    this.selectedIds.set(next);
    this.query.set('');
    this.error.set(null);
    this.onChange(next);
    this.onTouched();
  }

  protected remove(id: number): void {
    if (this.disabled()) {
      return;
    }
    const next = this.selectedIds().filter((item) => item !== id);
    this.selectedIds.set(next);
    this.error.set(null);
    this.onChange(next);
    this.onTouched();
  }

  protected createInline(): void {
    if (this.creating() || this.offline() || !this.canCreateInline()) {
      return;
    }
    const name = this.trimmedQuery();
    const colorHex = CATEGORY_COLORS[this.reference.tags().length % CATEGORY_COLORS.length].hex;
    this.creating.set(true);
    this.error.set(null);
    this.tagsApi.create({ name, colorHex }).subscribe({
      next: (created) => {
        this.creating.set(false);
        this.reference.upsertTag(created);
        this.select(created.id);
      },
      error: (e: unknown) => {
        this.creating.set(false);
        const problem = toProblem(e);
        this.error.set(
          isOfflineProblem(problem)
            ? 'Sem conexão: não foi possível criar a tag agora.'
            : messageFor(problem),
        );
      },
    });
  }
}
