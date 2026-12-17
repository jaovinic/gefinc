import { TestBed } from '@angular/core/testing';
import { TransactionPrefillService, type TransactionPrefill } from './transaction-prefill.service';

describe('TransactionPrefillService', () => {
  let service: TransactionPrefillService;

  const sample: TransactionPrefill = {
    kind: 'EXPENSE',
    recurrenceType: 'INSTALLMENT',
    amount: '1200.00',
    installments: 6,
    accountId: 2,
    categoryId: 10,
    purchaseDate: '2026-11-10',
    firstDueDate: '2026-12-10',
    description: 'Notebook',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TransactionPrefillService);
  });

  it('armazena e consome uma única vez com take()', () => {
    service.set(sample);
    expect(service.peek()).toEqual(sample);

    const taken = service.take();
    expect(taken).toEqual(sample);
    expect(service.take()).toBeNull();
    expect(service.peek()).toBeNull();
  });

  it('limpa o estado com clear()', () => {
    service.set(sample);
    service.clear();
    expect(service.take()).toBeNull();
  });
});
