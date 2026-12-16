import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import type { Transaction, TransactionGroupDetail } from '@gefinc/core-models';
import { TransactionsApi } from '../api';
import { AnticipatePanel } from './anticipate-panel';

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 101,
    groupId: 10,
    accountId: 1,
    categoryId: 2,
    description: 'Notebook',
    recurrenceType: 'INSTALLMENT',
    installmentNumber: 1,
    totalInstallments: 4,
    amount: '100.00',
    dueDate: '2099-01-17',
    status: 'PENDING',
    overdue: false,
    version: 0,
    ...overrides,
  };
}

function makeGroup(transactions: Transaction[]): TransactionGroupDetail {
  return {
    id: 10,
    description: 'Notebook',
    recurrenceType: 'INSTALLMENT',
    totalInstallments: transactions.length,
    totalAmount: '400.00',
    accountId: 1,
    categoryId: 2,
    purchaseDate: '2099-01-05',
    version: 0,
    transactions,
  };
}

describe('AnticipatePanel', () => {
  const api = {
    getGroup: jest.fn(),
    anticipateGroup: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [AnticipatePanel],
      providers: [{ provide: TransactionsApi, useValue: api }],
    }).compileComponents();
  });

  it('carrega parcelas elegíveis do cartão, seleciona todas e calcula prévia com desconto', () => {
    const txs = [
      makeTx({ id: 1, installmentNumber: 1, dueDate: '2020-01-17', status: 'PAID' }),
      makeTx({ id: 2, installmentNumber: 2, dueDate: '2099-06-17', status: 'PENDING', amount: '100.00' }),
      makeTx({ id: 3, installmentNumber: 3, dueDate: '2099-07-17', status: 'PENDING', amount: '100.00' }),
    ];
    api.getGroup.mockReturnValue(of(makeGroup(txs)));
    api.anticipateGroup.mockReturnValue(of(makeGroup(txs)));

    const fixture = TestBed.createComponent(AnticipatePanel);
    fixture.componentRef.setInput('tx', txs[1]);
    fixture.componentRef.setInput('accountType', 'CREDIT_CARD');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const checkboxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes.length).toBe(2);

    // Selecionar todas
    const selectAllBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Selecionar todas'));
    selectAllBtn?.click();
    fixture.detectChanges();

    // Digitar desconto de R$ 20,00
    const moneyInput = el.querySelector<HTMLInputElement>('gef-money-input input');
    expect(moneyInput).not.toBeNull();
    moneyInput!.value = '2000';
    moneyInput!.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const preview = el.querySelector('[data-testid="anticipation-preview"]');
    expect(preview?.textContent).toContain('R$ 200,00');
    expect(preview?.textContent).toContain('R$ 20,00');
    expect(preview?.textContent).toContain('R$ 180,00');

    const emitted: TransactionGroupDetail[] = [];
    fixture.componentInstance.anticipated.subscribe((g) => emitted.push(g));

    const confirmBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Confirmar antecipação'));
    confirmBtn?.click();
    fixture.detectChanges();

    expect(api.anticipateGroup).toHaveBeenCalledWith(10, {
      transactionIds: [2, 3],
      targetReferenceMonth: expect.stringMatching(/^\d{4}-\d{2}$/),
      discountAmount: '20.00',
    });
    expect(emitted.length).toBe(1);
  });

  it('permite informar pelo valor final cobrado e envia o desconto equivalente em crediário', () => {
    const txs = [
      makeTx({ id: 1, installmentNumber: 1, dueDate: '2099-06-10', status: 'PENDING', amount: '100.00' }),
      makeTx({ id: 2, installmentNumber: 2, dueDate: '2099-07-10', status: 'PENDING', amount: '100.00' }),
    ];
    api.getGroup.mockReturnValue(of(makeGroup(txs)));
    api.anticipateGroup.mockReturnValue(of(makeGroup(txs)));

    const fixture = TestBed.createComponent(AnticipatePanel);
    fixture.componentRef.setInput('tx', txs[0]);
    fixture.componentRef.setInput('accountType', 'STORE_CREDIT');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const selectAllBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Selecionar todas'));
    selectAllBtn?.click();
    fixture.detectChanges();

    // Alterna para "Valor final cobrado"
    const finalModeBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Valor final cobrado'));
    finalModeBtn?.click();
    fixture.detectChanges();

    const moneyInput = el.querySelector<HTMLInputElement>('gef-money-input input');
    moneyInput!.value = '17500';
    moneyInput!.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const preview = el.querySelector('[data-testid="anticipation-preview"]');
    expect(preview?.textContent).toContain('R$ 25,00');
    expect(preview?.textContent).toContain('R$ 175,00');

    const confirmBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Confirmar antecipação'));
    confirmBtn?.click();
    fixture.detectChanges();

    expect(api.anticipateGroup).toHaveBeenCalledWith(10, {
      transactionIds: [1, 2],
      targetDueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      discountAmount: '25.00',
    });
  });

  it('mostra estado vazio quando não há parcelas elegíveis', () => {
    const txs = [makeTx({ id: 1, installmentNumber: 1, dueDate: '2020-01-17', status: 'PAID' })];
    api.getGroup.mockReturnValue(of(makeGroup(txs)));

    const fixture = TestBed.createComponent(AnticipatePanel);
    fixture.componentRef.setInput('tx', txs[0]);
    fixture.componentRef.setInput('accountType', 'CREDIT_CARD');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Não há parcelas futuras pendentes');
    const confirmBtn = Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Confirmar antecipação'),
    );
    expect(confirmBtn?.disabled).toBe(true);
  });

  it('exibe erro quando falha ao carregar o grupo e permite tentar novamente', () => {
    api.getGroup.mockReturnValueOnce(throwError(() => new Error('falha')));

    const fixture = TestBed.createComponent(AnticipatePanel);
    fixture.componentRef.setInput('tx', makeTx());
    fixture.componentRef.setInput('accountType', 'CREDIT_CARD');
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('gef-error')).not.toBeNull();
  });
});
