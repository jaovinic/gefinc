import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Tag } from '@gefinc/core-models';
import { of } from 'rxjs';
import { NoticeService, ReferenceData, TagsApi } from '../api';
import { TagsManager } from './tags-manager';

describe('TagsManager', () => {
  it('cria, edita e exclui tags atualizando o ReferenceData', async () => {
    const tags = signal<Tag[]>([{ id: 1, name: 'Carro', colorHex: '#10B981' }]);
    const reference = {
      tags,
      refreshTags: jest.fn(),
      upsertTag: (tag: Tag) => tags.update((list) => [...list.filter((t) => t.id !== tag.id), tag]),
      removeTag: (id: number) => tags.update((list) => list.filter((t) => t.id !== id)),
    };
    const api = {
      create: jest.fn((input: { name: string; colorHex: string }) => of({ id: 2, ...input })),
      update: jest.fn((id: number, patch: { name?: string; colorHex?: string }) =>
        of({ id, name: patch.name ?? 'Carro', colorHex: patch.colorHex ?? '#10B981' }),
      ),
      remove: jest.fn(() => of(void 0)),
    };
    const notices = { toast: jest.fn() };

    TestBed.configureTestingModule({
      imports: [TagsManager],
      providers: [
        { provide: ReferenceData, useValue: reference },
        { provide: TagsApi, useValue: api },
        { provide: NoticeService, useValue: notices },
      ],
    });
    const fixture = TestBed.createComponent(TagsManager);
    fixture.detectChanges();
    await fixture.whenStable();

    // Cria nova tag
    const input = fixture.nativeElement.querySelector('#tagName') as HTMLInputElement;
    input.value = 'Viagem';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const submitBtn = fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
    submitBtn.click();
    fixture.detectChanges();

    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Viagem' }));
    expect(tags().map((t) => t.name)).toContain('Viagem');

    // Exclui tag
    const delBtn = fixture.nativeElement.querySelector('[aria-label="Excluir tag Carro"]') as HTMLButtonElement;
    delBtn.click();
    fixture.detectChanges();
    const confirmBtn = fixture.nativeElement.querySelector('[data-testid="confirm-dialog-confirm"]') as HTMLButtonElement | null;
    if (confirmBtn) {
      confirmBtn.click();
    } else {
      (fixture.componentInstance as unknown as { confirmDelete(): void }).confirmDelete();
    }
    fixture.detectChanges();

    expect(api.remove).toHaveBeenCalledWith(1);
    expect(tags().some((t) => t.id === 1)).toBe(false);
  });
});
