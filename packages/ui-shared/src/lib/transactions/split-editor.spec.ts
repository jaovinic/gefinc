import { TestBed } from '@angular/core/testing';
import type { Category } from '@gefinc/core-models';
import { SplitEditor, type SplitDraftRow, validateSplitRows } from './split-editor';
import { SplitBadge } from './split-badge';
import { ReferenceData } from '../api';
import { signal } from '@angular/core';

const CATEGORIES: Category[] = [
  { id: 1, name: 'Alimentação', type: 'EXPENSE', colorHex: '#22C55E', default: true },
  { id: 2, name: 'Limpeza', type: 'EXPENSE', colorHex: '#3B82F6', default: false },
  { id: 3, name: 'Saúde', type: 'EXPENSE', colorHex: '#EF4444', default: false },
];

describe('validateSplitRows', () => {
  it('aceita fatias válidas com soma exata e escolhe categoria principal pela maior fatia', () => {
    const rows: SplitDraftRow[] = [
      { categoryId: 1, amount: '40.00', note: 'Frutas' },
      { categoryId: 2, amount: '60.00', note: '' },
    ];
    const result = validateSplitRows(rows, '100.00');
    expect(result.valid).toBe(true);
    expect(result.error).toBeNull();
    expect(result.primaryCategoryId).toBe(2);
    expect(result.inputs).toEqual([
      { categoryId: 1, amount: '40.00', note: 'Frutas' },
      { categoryId: 2, amount: '60.00' },
    ]);
  });

  it('rejeita soma divergente, categorias duplicadas ou fatia incompleta', () => {
    expect(
      validateSplitRows(
        [
          { categoryId: 1, amount: '40.00', note: '' },
          { categoryId: 2, amount: '50.00', note: '' },
        ],
        '100.00',
      ).valid,
    ).toBe(false);

    expect(
      validateSplitRows(
        [
          { categoryId: 1, amount: '50.00', note: '' },
          { categoryId: 1, amount: '50.00', note: '' },
        ],
        '100.00',
      ).valid,
    ).toBe(false);

    expect(
      validateSplitRows(
        [
          { categoryId: 0, amount: '50.00', note: '' },
          { categoryId: 2, amount: '50.00', note: '' },
        ],
        '100.00',
      ).valid,
    ).toBe(false);
  });
});

describe('SplitEditor', () => {
  it('exibe o valor restante a alocar em tempo real e permite adicionar e remover fatias', () => {
    TestBed.configureTestingModule({ imports: [SplitEditor] });
    const fixture = TestBed.createComponent(SplitEditor);
    fixture.componentRef.setInput('categories', CATEGORIES);
    fixture.componentRef.setInput('totalAmount', '100.00');
    fixture.componentRef.setInput('value', [
      { categoryId: 1, amount: '40.00', note: '' },
      { categoryId: 2, amount: '35.00', note: '' },
    ]);
    fixture.detectChanges();

    const remainingEl = fixture.nativeElement.querySelector('[data-testid="split-remaining"]') as HTMLElement;
    expect(remainingEl.textContent).toContain('R$ 25,00');

    const emitted: SplitDraftRow[][] = [];
    fixture.componentInstance.valueChange.subscribe((rows) => emitted.push(rows));

    const addBtn = fixture.nativeElement.querySelector('[data-testid="split-add"]') as HTMLButtonElement;
    addBtn.click();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toHaveLength(3);
  });
});

describe('SplitBadge', () => {
  it('expande e recolhe o detalhamento das fatias ao clicar', () => {
    const refStub = {
      category: (id: number) => CATEGORIES.find((c) => c.id === id),
      categories: signal(CATEGORIES),
    };
    TestBed.configureTestingModule({
      imports: [SplitBadge],
      providers: [{ provide: ReferenceData, useValue: refStub }],
    });
    const fixture = TestBed.createComponent(SplitBadge);
    fixture.componentRef.setInput('splits', [
      { id: 10, categoryId: 1, amount: '40.00', note: 'Frutas' },
      { id: 11, categoryId: 2, amount: '60.00' },
    ]);
    fixture.detectChanges();

    const btn = fixture.nativeElement.querySelector('[data-testid="split-badge"]') as HTMLButtonElement;
    expect(btn.textContent).toContain('2 categorias');
    expect(fixture.nativeElement.querySelector('[data-testid="split-details"]')).toBeNull();

    btn.click();
    fixture.detectChanges();

    const details = fixture.nativeElement.querySelector('[data-testid="split-details"]') as HTMLElement;
    expect(details).not.toBeNull();
    expect(details.textContent).toContain('Alimentação');
    expect(details.textContent).toContain('R$ 40,00');
    expect(details.textContent).toContain('Frutas');
    expect(details.textContent).toContain('Limpeza');
    expect(details.textContent).toContain('R$ 60,00');
  });
});
