import { TestBed } from '@angular/core/testing';
import { configureHttpTesting } from '../../testing/testbed';
import { PaymentAttempts } from './payment-attempts';
import { SessionService } from './session.service';

describe('PaymentAttempts', () => {
  let originalUUID: PropertyDescriptor | undefined;
  let sequence: number;

  beforeEach(() => {
    sequence = 0;
    originalUUID = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => `chave-${++sequence}` });
    configureHttpTesting();
  });

  afterEach(() => {
    if (originalUUID) {
      Object.defineProperty(crypto, 'randomUUID', originalUUID);
    } else {
      delete (crypto as { randomUUID?: unknown }).randomUUID;
    }
  });

  const body = { amount: '100.00', paidAt: '2026-11-03' };

  it('devolve a mesma chave para o mesmo pagamento e outra para qualquer diferença', () => {
    const attempts = TestBed.inject(PaymentAttempts);
    const first = attempts.keyFor(2, '2026-11', 'pay', body);

    expect(attempts.keyFor(2, '2026-11', 'pay', { ...body })).toBe(first);
    const others = [
      attempts.keyFor(3, '2026-11', 'pay', body),
      attempts.keyFor(2, '2026-12', 'pay', body),
      attempts.keyFor(2, '2026-11', 'settle', { paidAt: body.paidAt }),
      attempts.keyFor(2, '2026-11', 'pay', { ...body, amount: '150.00' }),
    ];
    expect(new Set([first, ...others]).size).toBe(5);
    expect(attempts.keyFor(2, '2026-11', 'pay', body)).toBe(first);
  });

  it('forget descarta só aquele pagamento; forgetInvoice, os daquela fatura', () => {
    const attempts = TestBed.inject(PaymentAttempts);
    const paid = attempts.keyFor(2, '2026-11', 'pay', body);
    const settled = attempts.keyFor(2, '2026-11', 'settle', { paidAt: body.paidAt });
    const other = attempts.keyFor(22, '2026-11', 'pay', body);

    attempts.forget(2, '2026-11', 'pay', body);
    expect(attempts.keyFor(2, '2026-11', 'pay', body)).not.toBe(paid);
    expect(attempts.keyFor(2, '2026-11', 'settle', { paidAt: body.paidAt })).toBe(settled);

    attempts.forgetInvoice(2, '2026-11');
    expect(attempts.keyFor(2, '2026-11', 'settle', { paidAt: body.paidAt })).not.toBe(settled);
    expect(attempts.keyFor(22, '2026-11', 'pay', body)).toBe(other);
  });

  it('o fim da sessão apaga tudo', () => {
    const session = TestBed.inject(SessionService);
    const attempts = TestBed.inject(PaymentAttempts);
    session.authenticated.set(true);
    TestBed.tick();
    const first = attempts.keyFor(2, '2026-11', 'pay', body);

    session.authenticated.set(false);
    TestBed.tick();

    expect(attempts.keyFor(2, '2026-11', 'pay', body)).not.toBe(first);
  });

  it('sem crypto.randomUUID não há chave', () => {
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined });

    expect(TestBed.inject(PaymentAttempts).keyFor(2, '2026-11', 'pay', body)).toBeUndefined();
  });
});
