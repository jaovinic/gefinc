import { Injectable, effect, inject } from '@angular/core';
import type { Month } from '@gefinc/core-models';
import { newIdempotencyKey } from './idempotency';
import { SessionService } from './session.service';

export type PaymentRoute = 'pay' | 'settle';

/**
 * Chave de idempotência de cada pagamento de fatura ainda sem resposta definitiva, para repetir o
 * "Confirmar" sem pagar duas vezes. Uma por combinação de fatura, rota e corpo: trocar o valor e
 * voltar não perde a chave anterior. Fica só em memória e fora do `index.ts`, no chunk da tela.
 */
@Injectable({ providedIn: 'root' })
export class PaymentAttempts {
  private readonly session = inject(SessionService);
  private readonly keys = new Map<string, string>();

  constructor() {
    effect(() => {
      if (!this.session.authenticated()) {
        this.keys.clear();
      }
    });
  }

  keyFor(accountId: number, month: Month, route: PaymentRoute, body: object): string | undefined {
    const fingerprint = this.fingerprint(accountId, month, route, body);
    const key = this.keys.get(fingerprint) ?? newIdempotencyKey();
    if (key) {
      this.keys.set(fingerprint, key);
    }
    return key;
  }

  forget(accountId: number, month: Month, route: PaymentRoute, body: object): void {
    this.keys.delete(this.fingerprint(accountId, month, route, body));
  }

  /** Depois de desfazer um pagamento, qualquer repetição daquela fatura é um pagamento novo. */
  forgetInvoice(accountId: number, month: Month): void {
    const prefix = `${accountId}/${month}/`;
    for (const fingerprint of [...this.keys.keys()]) {
      if (fingerprint.startsWith(prefix)) {
        this.keys.delete(fingerprint);
      }
    }
  }

  private fingerprint(accountId: number, month: Month, route: PaymentRoute, body: object): string {
    return `${accountId}/${month}/${route}/${JSON.stringify(body)}`;
  }
}
