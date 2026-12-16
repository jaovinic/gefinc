import { Component, OnInit, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Tag } from '@gefinc/core-models';
import { NoticeService, ReferenceData, TagsApi, messageFor, toProblem } from '../api';
import { CATEGORY_COLORS, ColorSwatch } from '../color-swatch/color-swatch';
import { Icon } from '../icons/icon';
import { ConfirmDialog } from '../layout/confirm-dialog';
import { TagChip } from './tag-chip';

/** Gestão de tags reutilizáveis: criar, renomear, trocar cor e excluir. */
@Component({
  selector: 'gef-tags-manager',
  host: { class: 'block' },
  imports: [ColorSwatch, ConfirmDialog, FormsModule, Icon, TagChip],
  template: `
    <div class="space-y-4">
      <form (ngSubmit)="save()" class="space-y-3 rounded-xl border border-gefinc-border p-3" novalidate>
        <p class="text-body-base font-semibold">{{ editing() ? 'Editar tag' : 'Nova tag' }}</p>
        @if (error(); as text) {
          <p class="gef-alert-error" role="alert">{{ text }}</p>
        }
        <div>
          <label class="gef-label" for="tagName">Nome</label>
          <input
            id="tagName"
            name="tagName"
            class="gef-input"
            maxlength="50"
            placeholder="Ex.: viagem-ferias, reembolsavel, carro"
            [ngModel]="name()"
            (ngModelChange)="name.set($event); error.set(null)"
          />
        </div>
        <div>
          <p class="gef-label">Cor</p>
          <gef-color-swatch label="Cor da tag" [ngModel]="colorHex()" name="tagColor" (ngModelChange)="colorHex.set($event ?? defaultColor)" />
        </div>
        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          @if (editing()) {
            <button type="button" class="gef-btn-secondary w-full sm:w-auto" (click)="cancelEdit()">Cancelar</button>
          }
          <button type="submit" class="gef-btn-primary sm:w-auto" [disabled]="busy()">
            {{ editing() ? 'Salvar alteração' : 'Criar tag' }}
          </button>
        </div>
      </form>

      @if (reference.tags().length === 0) {
        <p class="py-4 text-center text-body-base text-gefinc-muted">Nenhuma tag cadastrada ainda.</p>
      } @else {
        <ul class="divide-y divide-gefinc-border rounded-xl border border-gefinc-border">
          @for (tag of reference.tags(); track tag.id) {
            <li class="flex items-center justify-between gap-3 px-3 py-2.5" data-testid="managed-tag-row">
              <gef-tag-chip [tag]="tag" />
              <div class="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  class="gef-icon-btn"
                  [attr.aria-label]="'Editar tag ' + tag.name"
                  (click)="startEdit(tag)"
                >
                  <gef-icon name="edit" [size]="16" />
                </button>
                <button
                  type="button"
                  class="gef-icon-btn text-gefinc-danger"
                  [attr.aria-label]="'Excluir tag ' + tag.name"
                  (click)="askDelete(tag)"
                >
                  <gef-icon name="trash" [size]="16" />
                </button>
              </div>
            </li>
          }
        </ul>
      }

      <gef-confirm-dialog
        [open]="!!deleting()"
        heading="Excluir tag"
        [confirmLabel]="deleteConfirmLabel()"
        busyLabel="Excluindo…"
        [busy]="busy()"
        [error]="deleteError()"
        (confirmed)="confirmDelete()"
        (cancelled)="deleting.set(null)"
      >
        @if (deleting(); as tag) {
          <p>Excluir a tag <strong>{{ tag.name }}</strong>? Os lançamentos associados continuam existindo, apenas sem esta tag.</p>
        }
      </gef-confirm-dialog>
    </div>
  `,
})
export class TagsManager implements OnInit {
  private readonly api = inject(TagsApi);
  private readonly notices = inject(NoticeService);
  protected readonly reference = inject(ReferenceData);

  readonly changed = output<void>();

  protected readonly defaultColor = CATEGORY_COLORS[8].hex;
  protected readonly name = signal('');
  protected readonly colorHex = signal(this.defaultColor);
  protected readonly editing = signal<Tag | null>(null);
  protected readonly deleting = signal<Tag | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly deleteError = signal<string | null>(null);

  ngOnInit(): void {
    this.reference.refreshTags();
  }

  protected startEdit(tag: Tag): void {
    this.editing.set(tag);
    this.name.set(tag.name);
    this.colorHex.set(tag.colorHex);
    this.error.set(null);
  }

  protected cancelEdit(): void {
    this.editing.set(null);
    this.name.set('');
    this.colorHex.set(this.defaultColor);
    this.error.set(null);
  }

  protected save(): void {
    if (this.busy()) {
      return;
    }
    const trimmed = this.name().trim();
    if (!trimmed) {
      this.error.set('Informe o nome da tag.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    const current = this.editing();
    const request = current
      ? this.api.update(current.id, { name: trimmed, colorHex: this.colorHex() })
      : this.api.create({ name: trimmed, colorHex: this.colorHex() });
    request.subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.reference.upsertTag(saved);
        this.cancelEdit();
        this.changed.emit();
        this.notices.toast(current ? 'Tag atualizada.' : 'Tag criada.');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.error.set(messageFor(toProblem(e)));
      },
    });
  }

  protected askDelete(tag: Tag): void {
    this.deleteError.set(null);
    this.deleting.set(tag);
  }

  protected deleteConfirmLabel(): string {
    const tag = this.deleting();
    return tag ? `Excluir "${tag.name}"` : 'Excluir';
  }

  protected confirmDelete(): void {
    const tag = this.deleting();
    if (!tag || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.deleteError.set(null);
    this.api.remove(tag.id).subscribe({
      next: () => {
        this.busy.set(false);
        if (this.editing()?.id === tag.id) {
          this.cancelEdit();
        }
        this.reference.removeTag(tag.id);
        this.deleting.set(null);
        this.changed.emit();
        this.notices.toast('Tag excluída.');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.deleteError.set(messageFor(toProblem(e)));
      },
    });
  }
}
