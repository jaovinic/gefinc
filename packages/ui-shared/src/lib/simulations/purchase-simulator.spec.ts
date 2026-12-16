import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import type { Account, Category, PurchaseSimulationResult } from '@gefinc/core-models';
import { ReferenceData, SimulationsApi } from '../api';
import { APP_PATHS, type AppPaths } from '../layout/app-paths';
import { TransactionPrefillService } from '../transactions/transaction-prefill.service';
import { PurchaseSimulator } from './purchase-simulator';

jest.mock('chart.js', () => {
  class Chart {
    static register = jest.fn();
    data: unknown;
    options: unknown;
    constructor(_canvas: unknown, config: { data: unknown; options: unknown }) {
      this.data = config.data;
      this.options = config.options;
    }
    update = jest.fn();
    destroy = jest.fn();
  }
  return {
    Chart,
    LineController: {},
    LineElement: {},
    PointElement: {},
    CategoryScale: {},
    LinearScale: {},
    Filler: {},
    Tooltip: {},
  };
});

const ACCOUNTS: Account[] = [
  {
    id: 1,
    name: 'Itaú',
    type: 'CHECKING',
    holderType: 'PF',
    openingBalance: '3000.00',
    includeInBalance: true,
    active: true,
    version: 1,
  },
  {
    id: 2,
    name: 'Nubank',
    type: 'CREDIT_CARD',
    closingDay: 10,
    dueDay: 17,
    bankAccountId: 1,
    creditLimit: '2000.00',
    openingBalance: '0.00',
    includeInBalance: true,
    active: true,
    version: 1,
  },
];

const CATEGORIES: Category[] = [
  { id: 10, name: 'Eletrônicos', type: 'EXPENSE', colorHex: '#00b4d8', version: 1 },
  { id: 11, name: 'Salário', type: 'INCOME', colorHex: '#10b981', version: 1 },
];

const SAFE_RESULT: PurchaseSimulationResult = {
  verdict: 'SAFE',
  summary: 'Compra dentro da sua capacidade financeira.',
  alerts: [],
  installments: [
    { number: 1, amount: '300.00', dueDate: '2026-12-17', referenceMonth: '2026-12' },
    { number: 2, amount: '300.00', dueDate: '2027-01-17', referenceMonth: '2027-01' },
  ],
  cardLimitImpact: {
    accountId: 2,
    accountName: 'Nubank',
    creditLimit: '2000.00',
    usedBefore: '400.00',
    usedAfter: '1000.00',
    availableBefore: '1600.00',
    availableAfter: '1000.00',
    usagePercentBefore: 20,
    usagePercentAfter: 50,
    status: 'OK',
  },
  budgetImpact: null,
  cashflowImpact: {
    affectsBalance: true,
    monthsCount: 2,
    lowestBalanceBefore: '3000.00',
    lowestBalanceAfter: '2400.00',
    lowestBalanceMonthAfter: '2027-01',
    goesNegative: false,
    firstNegativeMonth: null,
    months: [
      { month: '2026-12', addedExpense: '300.00', projectedEndBalanceBefore: '3000.00', projectedEndBalanceAfter: '2700.00' },
      { month: '2027-01', addedExpense: '300.00', projectedEndBalanceBefore: '3000.00', projectedEndBalanceAfter: '2400.00' },
    ],
  },
  incomeCommitmentImpact: {
    month: '2026-12',
    totalIncome: '5000.00',
    committedBefore: '1000.00',
    committedAfter: '1300.00',
    freeMarginBefore: '4000.00',
    freeMarginAfter: '3700.00',
    ratioBefore: 20,
    ratioAfter: 26,
    verdict: 'SAFE',
  },
};

function setup(paths: AppPaths = { transactions: '/transactions', accounts: '/accounts', simulator: '/simulator' }) {
  const simulatePurchase = jest.fn(() => of(SAFE_RESULT));
  const navigateByUrl = jest.fn(() => Promise.resolve(true));

  TestBed.configureTestingModule({
    imports: [PurchaseSimulator],
    providers: [
      { provide: SimulationsApi, useValue: { simulatePurchase } },
      {
        provide: ReferenceData,
        useValue: {
          refresh: jest.fn(),
          accounts: jest.fn(() => ACCOUNTS),
          categories: jest.fn(() => CATEGORIES),
          account: (id: number) => ACCOUNTS.find((a) => a.id === id),
        },
      },
      { provide: Router, useValue: { navigateByUrl } },
      { provide: APP_PATHS, useValue: paths },
    ],
  });

  const fixture = TestBed.createComponent(PurchaseSimulator);
  fixture.detectChanges();
  const prefill = TestBed.inject(TransactionPrefillService);
  prefill.clear();
  return { fixture, simulatePurchase, navigateByUrl, prefill };
}

describe('PurchaseSimulator', () => {
  it('envia simulação ao servidor e exibe semáforo e impactos', () => {
    const { fixture, simulatePurchase } = setup();
    const cmp = fixture.componentInstance as unknown as {
      form: { patchValue: (v: Record<string, unknown>) => void };
      submit: () => void;
    };

    cmp.form.patchValue({
      amount: '600.00',
      installments: 2,
      accountId: 2,
      categoryId: 10,
      purchaseDate: '2026-11-11',
      description: 'Fone',
    });
    cmp.submit();
    fixture.detectChanges();

    expect(simulatePurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: '600.00',
        installments: 2,
        accountId: 2,
        categoryId: 10,
      }),
    );

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="simulation-verdict"]')?.textContent).toContain('Pode comprar');
    expect(el.textContent).toContain('Nubank');
    expect(el.textContent).toContain('26%');
  });

  it('converte simulação em lançamento via TransactionPrefillService sem vazar dados na URL (Web)', () => {
    const { fixture, navigateByUrl, prefill } = setup();
    const cmp = fixture.componentInstance as unknown as {
      form: { patchValue: (v: Record<string, unknown>) => void };
      submit: () => void;
      registerAsTransaction: () => void;
    };

    cmp.form.patchValue({
      amount: '600.00',
      installments: 2,
      accountId: 2,
      categoryId: 10,
      purchaseDate: '2026-11-11',
      description: 'Fone',
    });
    cmp.submit();
    fixture.detectChanges();

    cmp.registerAsTransaction();

    expect(navigateByUrl).toHaveBeenCalledWith('/transactions');
    expect(prefill.take()).toEqual(
      expect.objectContaining({
        kind: 'EXPENSE',
        recurrenceType: 'INSTALLMENT',
        amount: '600.00',
        installments: 2,
        accountId: 2,
        categoryId: 10,
        description: 'Fone',
      }),
    );
  });

  it('no Mobile leva para /novo em cartão/à vista e para /lancamentos se parcelado em conta corrente', () => {
    const { fixture, navigateByUrl, prefill } = setup({
      transactions: '/lancamentos',
      accounts: '/contas',
      newEntry: '/novo',
      simulator: '/simulador',
    });
    const cmp = fixture.componentInstance as unknown as {
      form: { patchValue: (v: Record<string, unknown>) => void };
      submit: () => void;
      registerAsTransaction: () => void;
    };

    // Parcelado em cartão -> /novo
    cmp.form.patchValue({ amount: '600.00', installments: 2, accountId: 2, categoryId: 10 });
    cmp.submit();
    cmp.registerAsTransaction();
    expect(navigateByUrl).toHaveBeenLastCalledWith('/novo');
    prefill.clear();

    // Parcelado em conta corrente -> /lancamentos
    cmp.form.patchValue({ amount: '600.00', installments: 3, accountId: 1, categoryId: 10 });
    cmp.submit();
    cmp.registerAsTransaction();
    expect(navigateByUrl).toHaveBeenLastCalledWith('/lancamentos');
  });

  it('exibe mensagem de erro quando a API falha', () => {
    const { fixture, simulatePurchase } = setup();
    simulatePurchase.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 422, error: { code: 'VALIDATION_ERROR', detail: 'Conta inativa.' } })),
    );

    const cmp = fixture.componentInstance as unknown as {
      form: { patchValue: (v: Record<string, unknown>) => void };
      submit: () => void;
    };
    cmp.form.patchValue({ amount: '100.00', installments: 1, accountId: 1, categoryId: 10 });
    cmp.submit();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Conta inativa.');
  });
});
