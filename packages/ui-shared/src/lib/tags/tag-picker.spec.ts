import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import type { Tag } from '@gefinc/core-models';
import { of } from 'rxjs';
import { ReferenceData, TagsApi } from '../api';
import { TagPicker } from './tag-picker';

@Component({
  imports: [FormsModule, TagPicker],
  template: `<gef-tag-picker [(ngModel)]="selected" [offline]="offline()" />`,
})
class Host {
  selected: number[] = [];
  readonly offline = signal(false);
}

describe('TagPicker', () => {
  const initialTags: Tag[] = [
    { id: 1, name: 'Viagem', colorHex: '#3B82F6' },
    { id: 2, name: 'Carro', colorHex: '#10B981' },
  ];

  function setup() {
    const tagsSignal = signal<Tag[]>([...initialTags]);
    const reference = {
      tags: tagsSignal,
      upsertTag: (tag: Tag) => tagsSignal.update((list) => [...list.filter((t) => t.id !== tag.id), tag]),
    };
    const tagsApi = {
      create: jest.fn((input: { name: string; colorHex: string }) => of({ id: 99, ...input })),
    };

    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        { provide: ReferenceData, useValue: reference },
        { provide: TagsApi, useValue: tagsApi },
      ],
    });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    return { fixture, tagsApi, tagsSignal };
  }

  it('filtra sugestões e permite selecionar e remover tags', () => {
    const { fixture } = setup();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    input.dispatchEvent(new Event('focus'));
    input.value = 'via';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const option = fixture.nativeElement.querySelector('[role="option"]') as HTMLButtonElement;
    expect(option.textContent).toContain('Viagem');
    option.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.selected).toEqual([1]);
    expect(fixture.nativeElement.querySelectorAll('[data-testid="tag-chip"]').length).toBe(1);

    const removeBtn = fixture.nativeElement.querySelector('[aria-label="Remover tag Viagem"]') as HTMLButtonElement;
    removeBtn.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selected).toEqual([]);
  });

  it('cria tag inline quando online e bloqueia criação quando offline', () => {
    const { fixture, tagsApi } = setup();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;

    // Offline bloqueia criação inline
    fixture.componentInstance.offline.set(true);
    input.dispatchEvent(new Event('focus'));
    input.value = 'IRPF';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const createBtnOffline = fixture.nativeElement.querySelector('[data-testid="tag-picker-create"]') as HTMLButtonElement;
    expect(createBtnOffline.disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('[data-testid="tag-picker-offline-hint"]')).toBeTruthy();

    // Online cria e seleciona
    fixture.componentInstance.offline.set(false);
    fixture.detectChanges();
    const createBtn = fixture.nativeElement.querySelector('[data-testid="tag-picker-create"]') as HTMLButtonElement;
    expect(createBtn.disabled).toBe(false);
    createBtn.click();
    fixture.detectChanges();

    expect(tagsApi.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'IRPF' }));
    expect(fixture.componentInstance.selected).toEqual([99]);
  });
});
