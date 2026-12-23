import { HttpTestingController } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { currentMonth, monthLabelBR, todayIso } from '@gefinc/utils';
import { API, CATEGORIES, clickButton, configureHttpTesting, fillDate, type } from '../../testing/testbed';
import { NoticeService } from '../api';
import { Viewport } from '../viewport/viewport';
import { InvoicesPage } from './invoices-page';

const NOW = new Date(2026, 10, 3, 12, 0);
const month = currentMonth(NOW);
const item = (over: object) => ({
  id: 1, groupId: 9, accountId: 2, categoryId: 10, description: 'Notebook', recurrenceType: 'VARIABLE',
  installmentNumber: 1, totalInstallments: 1, amount: '600.00', dueDate: `${month}-17`, status: 'PENDING',
  overdue: false, settledByInvoicePayment: false, version: 0, ...over,
});
const invoice = (over: object = {}) => ({
  accountId: 2, month, dueDate: `${month}-17`, total: '1000.00', paidIndividually: '0.00',
  paidByInvoicePayments: '0.00', remaining: '1000.00',
  items: [item({}), item({ id: 2, description: 'Tênis', amount: '400.00' })], payments: [], ...over,
});
const projection = {
  months: [month],
  cards: [{ accountId: 2, name: 'Nubank', totalCommitted: '1000.00', invoices: [{ month, total: '1000.00', remaining: '1000.00' }] }],
};

describe('InvoicesPage', () => {
  async function setup(inv: object = invoice(), compact?: boolean) {
    if (compact !== undefined) {
      TestBed.configureTestingModule({ providers: [{ provide: Viewport, useValue: { compact: signal(compact) } }] });
    }
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(InvoicesPage);
    fixture.detectChanges();
    ctx.flushReference();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/accounts/2/invoices/${month}`).flush(inv);
    ctx.http.expectOne((r) => r.url === `${API}/invoices/projection`).flush(projection);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { ...ctx, fixture, el: fixture.nativeElement as HTMLElement };
  }

  const reload = (http: HttpTestingController, inv: object = invoice()) => {
    http.expectOne((r) => r.url === `${API}/accounts/2/invoices/${month}`).flush(inv);
    http.expectOne((r) => r.url === `${API}/invoices/projection`).flush(projection);
    http.match((r) => r.url === `${API}/accounts`).forEach((r) =>
      r.flush([
        { id: 1, name: 'Itaú', type: 'CHECKING', active: true, version: 0 },
        { id: 2, name: 'Nubank', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, active: true, version: 0 },
      ]),
    );
    http.match((r) => r.url === `${API}/categories`).forEach((r) => r.flush(CATEGORIES));
  };

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask', 'setImmediate'] });
    jest.setSystemTime(NOW);
  });

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('depois de um 409, a fatura continua atualizando quando os dados mudam por fora', async () => {
    const { http, fixture } = await setup();
    const notices = TestBed.inject(NoticeService);
    notices.staleVersion();
    fixture.detectChanges();
    reload(http);

    notices.dataChanged();
    fixture.detectChanges();
    reload(http);
  });

  it('sem cartão cadastrado orienta a cadastrar um', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(InvoicesPage);
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/accounts`).flush([{ id: 1, name: 'Itaú', type: 'CHECKING', active: true, version: 0 }]);
    ctx.http.expectOne((r) => r.url === `${API}/categories`).flush(CATEGORIES);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Nenhum cartão cadastrado');
  });

  it('escolhe o cartão pelo seletor com ícone e nome, e a projeção mostra o selo do cartão', async () => {
    const { el } = await setup();
    const trigger = el.querySelector('gef-account-picker button[aria-haspopup]') as HTMLButtonElement;
    expect(trigger.textContent).toContain('Nubank');
    expect(trigger.querySelector('svg')).not.toBeNull();
    expect(el.querySelector('table[aria-label="Projeção de faturas"] gef-account-badge')?.textContent).toContain('Nubank');
  });

  it('mostra total, pago, restante, vencimento, itens e projeção', async () => {
    const { el } = await setup();
    expect(el.textContent).toContain('R$ 1.000,00');
    expect(el.textContent).toContain('Notebook');
    expect(el.textContent).toContain('Tênis');
    expect(el.querySelector('[aria-label="Projeção de faturas"]')?.textContent).toContain('Nubank');
  });

  it('pagar parte envia o valor e a data e recarrega a fatura', async () => {
    const { http, el, fixture } = await setup();
    clickButton(el, 'Pagar parte');
    fixture.detectChanges();
    type(el, '[role="dialog"] gef-money-input input', '30000');
    fixture.detectChanges();
    clickButton(el, 'Confirmar');

    const post = http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments` });
    expect(post.request.body).toEqual({ amount: '300.00', paidAt: todayIso() });
    post.flush(invoice({ remaining: '700.00', paidByInvoicePayments: '300.00' }));
    reload(http, invoice({ remaining: '700.00', paidByInvoicePayments: '300.00', payments: [{ id: 5, amount: '300.00', paidAt: todayIso() }] }));
    fixture.detectChanges();
    expect(el.textContent).toContain('R$ 700,00');
    expect(el.textContent).toContain('Pagamentos da fatura');
  });

  it('pagar parte confirma com um aviso que oferece Desfazer o pagamento', async () => {
    const { http, el, fixture } = await setup();
    const notices = TestBed.inject(NoticeService);
    clickButton(el, 'Pagar parte');
    fixture.detectChanges();
    type(el, '[role="dialog"] gef-money-input input', '30000');
    fixture.detectChanges();
    clickButton(el, 'Confirmar');
    const paidInvoice = invoice({ remaining: '700.00', payments: [{ id: 4, amount: '100.00', paidAt: `${month}-01` }, { id: 5, amount: '300.00', paidAt: todayIso() }] });
    http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments` }).flush(paidInvoice);
    reload(http, paidInvoice);

    const [toast] = notices.toasts();
    expect(toast.message).toBe('Pagamento da fatura registrado.');
    notices.runUndo(toast.id);
    http.expectOne({ method: 'DELETE', url: `${API}/invoice-payments/5` }).flush(invoice());
    reload(http);
  });

  it('o status dos itens tem ícone além do texto e da cor', async () => {
    const { el } = await setup(invoice({ items: [item({ status: 'PAID' }), item({ id: 2, overdue: true }), item({ id: 3 })] }));
    const badges = Array.from(el.querySelectorAll('tbody span.rounded-full'));
    expect(badges.length).toBeGreaterThanOrEqual(3);
    expect(badges.every((b) => b.querySelector('svg') !== null)).toBe(true);
  });

  it('quitar fatura usa o restante total', async () => {
    const { http, el, fixture } = await setup();
    clickButton(el, 'Quitar fatura');
    fixture.detectChanges();
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('R$ 1.000,00');
    clickButton(el, 'Confirmar');
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments/settle` });
    expect(post.request.body).toEqual({ paidAt: todayIso() });
    post.flush(invoice({ remaining: '0.00' }));
    reload(http, invoice({ remaining: '0.00', items: [item({ status: 'PAID' })] }));
  });

  it('pagamento acima do restante mostra a mensagem do servidor', async () => {
    const { http, el, fixture } = await setup();
    clickButton(el, 'Pagar parte');
    fixture.detectChanges();
    type(el, '[role="dialog"] gef-money-input input', '999999');
    clickButton(el, 'Confirmar');
    http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments` }).flush(
      { code: 'INVOICE_BALANCE_VIOLATION', detail: 'O pagamento não pode ser maior que o saldo restante da fatura (R$ 1000.00).' },
      { status: 409, statusText: 'Conflict' },
    );
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('saldo restante da fatura');
  });

  it('pagar com a data apagada ou incompleta não envia e avisa dentro do painel, junto ao campo', async () => {
    const { http, el, fixture } = await setup();
    clickButton(el, 'Quitar fatura');
    fixture.detectChanges();
    type(el, '#paidAt', '0511');
    clickButton(el, 'Confirmar');
    fixture.detectChanges();

    http.expectNone({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments/settle` });
    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    const alert = dialog.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('Informe uma data válida');
    expect(el.querySelector('#paidAt')?.getAttribute('aria-describedby')).toContain(alert.id);
    expect(el.querySelectorAll('[role="alert"]')).toHaveLength(1);

    fillDate(el, '#paidAt', '2026-11-05');
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    clickButton(el, 'Confirmar');
    const post = http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments/settle` });
    expect(post.request.body).toEqual({ paidAt: '2026-11-05' });
    post.flush(invoice({ remaining: '0.00' }));
    reload(http, invoice({ remaining: '0.00', items: [item({ status: 'PAID' })] }));
  });

  it('pagar parte sem valor avisa dentro do painel; o erro do servidor também fica no painel', async () => {
    const { http, el, fixture } = await setup(invoice(), true);
    clickButton(el, 'Pagar parte');
    fixture.detectChanges();
    clickButton(el, 'Confirmar');
    fixture.detectChanges();
    const sheet = el.querySelector('[role="dialog"].gef-sheet') as HTMLElement;
    expect(sheet.querySelector('[role="alert"]')?.textContent).toContain('Informe o valor do pagamento.');
    expect(el.querySelectorAll('[role="alert"]')).toHaveLength(1);

    type(el, '[role="dialog"] gef-money-input input', '999999');
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    clickButton(el, 'Confirmar');
    http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments` }).flush(
      { code: 'INVOICE_BALANCE_VIOLATION', detail: 'O pagamento não pode ser maior que o saldo restante da fatura (R$ 1000.00).' },
      { status: 409, statusText: 'Conflict' },
    );
    fixture.detectChanges();
    expect(sheet.querySelector('[role="alert"]')?.textContent).toContain('saldo restante da fatura');
    expect(el.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('desfazer um pagamento pede confirmação e só então chama a API e recarrega', async () => {
    const { http, el, fixture } = await setup(invoice({ remaining: '700.00', payments: [{ id: 5, amount: '300.00', paidAt: `${month}-10` }] }));
    clickButton(el, 'Desfazer');
    fixture.detectChanges();
    http.expectNone({ method: 'DELETE', url: `${API}/invoice-payments/5` });
    const dialog = el.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain(`Desfazer o pagamento de 10/${month.slice(5)}/${month.slice(0, 4)} (R$ 300,00)? Os itens que ele quitou voltam a pendentes.`);
    clickButton(el, 'Desfazer pagamento');
    http.expectOne({ method: 'DELETE', url: `${API}/invoice-payments/5` }).flush(invoice());
    reload(http);
  });

  it('cancelar a confirmação de desfazer não chama a API', async () => {
    const { http, el, fixture } = await setup(invoice({ remaining: '700.00', payments: [{ id: 5, amount: '300.00', paidAt: `${month}-10` }] }));
    clickButton(el, 'Desfazer');
    fixture.detectChanges();
    (el.querySelector('[data-testid="confirm-cancel"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    http.expectNone({ method: 'DELETE', url: `${API}/invoice-payments/5` });
  });

  it('erro ao desfazer fica dentro do diálogo', async () => {
    const { http, el, fixture } = await setup(invoice({ remaining: '700.00', payments: [{ id: 5, amount: '300.00', paidAt: `${month}-10` }] }));
    clickButton(el, 'Desfazer');
    fixture.detectChanges();
    clickButton(el, 'Desfazer pagamento');
    http.expectOne({ method: 'DELETE', url: `${API}/invoice-payments/5` }).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('erro inesperado');
  });

  describe('painel de pagamento', () => {
    const invoiceUrl = (m = month) => `${API}/accounts/2/invoices/${m}`;
    const invoiceRequest = (http: HttpTestingController, m = month) => http.expectOne((r) => r.method === 'GET' && r.url === invoiceUrl(m));
    const button = (el: HTMLElement, label: string) =>
      Array.from(el.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label) as HTMLButtonElement;
    const sheet = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="dialog"].gef-sheet');

    async function openPanel(label = 'Pagar parte', inv: object = invoice(), compact = false) {
      const ctx = await setup(inv, compact);
      const trigger = button(ctx.el, label);
      trigger.focus();
      trigger.click();
      ctx.fixture.detectChanges();
      await ctx.fixture.whenStable();
      return { ...ctx, trigger };
    }

    /** Quita pelo painel e responde o POST: as releituras ficam pendentes. */
    async function settleInvoice() {
      const ctx = await openPanel('Quitar fatura');
      button(ctx.el, 'Confirmar').click();
      ctx.http.expectOne({ method: 'POST', url: `${invoiceUrl()}/payments/settle` }).flush(invoice({ remaining: '0.00' }));
      ctx.fixture.detectChanges();
      await ctx.fixture.whenStable();
      return ctx;
    }

    for (const compact of [false, true]) {
      it(`é o gef-sheet ${compact ? 'no celular' : 'no desktop'}, com o rodapé de ações`, async () => {
        const { el } = await openPanel('Pagar parte', invoice(), compact);

        expect(sheet(el)?.getAttribute('aria-label')).toBe('Pagamento da fatura');
        const actions = Array.from(sheet(el)?.querySelectorAll('.gef-sheet-actions button') ?? []).map((b) => b.textContent?.trim());
        expect(actions).toEqual(['Cancelar', 'Confirmar']);
        expect(sheet(el)?.contains(document.activeElement)).toBe(true);
      });
    }

    const closers: [string, (el: HTMLElement) => void][] = [
      ['Cancelar', (el) => button(el, 'Cancelar').click()],
      ['Fechar', (el) => button(el, 'Fechar').click()],
      ['Escape', () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ];
    for (const [name, close] of closers) {
      it(`${name} fecha o painel e devolve o foco a quem o abriu`, async () => {
        const { el, fixture, trigger } = await openPanel();

        close(el);
        fixture.detectChanges();

        expect(sheet(el)).toBeNull();
        expect(document.activeElement).toBe(trigger);
      });
    }

    it('com o pagamento em andamento, não fecha', async () => {
      const { http, el, fixture } = await openPanel('Quitar fatura');
      button(el, 'Confirmar').click();
      fixture.detectChanges();

      expect(button(el, 'Cancelar').disabled).toBe(true);
      button(el, 'Fechar').click();
      fixture.detectChanges();
      expect(sheet(el)).not.toBeNull();

      http.expectOne({ method: 'POST', url: `${invoiceUrl()}/payments/settle` }).flush(invoice({ remaining: '0.00' }));
      fixture.detectChanges();
      expect(sheet(el)).toBeNull();
      reload(http, invoice({ remaining: '0.00' }));
    });

    it('depois de salvar, a fatura continua na tela e as ações ficam bloqueadas até a releitura', async () => {
      const inv = invoice({ remaining: '700.00', payments: [{ id: 5, amount: '300.00', paidAt: `${month}-10` }] });
      const { http, el, fixture } = await openPanel('Pagar parte', inv);
      type(el, '[role="dialog"] gef-money-input input', '10000');
      button(el, 'Confirmar').click();
      http.expectOne({ method: 'POST', url: `${invoiceUrl()}/payments` }).flush(inv);
      fixture.detectChanges();

      expect(el.textContent).not.toContain('Carregando fatura');
      expect(el.textContent).toContain('Notebook');
      const blocked = ['Pagar parte', 'Quitar fatura', `Desfazer pagamento de 10/${month.slice(5)}/${month.slice(0, 4)}`];
      for (const label of blocked) {
        expect(button(el, label).getAttribute('aria-disabled')).toBe('true');
        expect(button(el, label).classList).toContain('opacity-50');
        expect(button(el, label).disabled).toBe(false);
        button(el, label).click();
      }
      fixture.detectChanges();
      expect(el.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();

      reload(http, inv);
      fixture.detectChanges();
      for (const label of blocked) {
        expect(button(el, label).getAttribute('aria-disabled')).toBeNull();
      }
    });

    it('fatura quitada tira os botões e leva o foco ao título', async () => {
      const { http, el, fixture } = await settleInvoice();

      reload(http, invoice({ remaining: '0.00' }));
      fixture.detectChanges();
      await fixture.whenStable();

      expect(button(el, 'Quitar fatura')).toBeUndefined();
      expect(document.activeElement).toBe(el.querySelector('h1'));
    });

    it('a recarga por dados alterados não fecha o painel nem apaga o que foi digitado', async () => {
      const { http, el, fixture } = await openPanel();
      type(el, '[role="dialog"] gef-money-input input', '12345');
      fixture.detectChanges();

      TestBed.inject(NoticeService).dataChanged();
      fixture.detectChanges();
      expect(el.textContent).not.toContain('Carregando fatura');
      reload(http, invoice({ remaining: '500.00' }));
      fixture.detectChanges();

      expect(sheet(el)?.textContent).toContain('R$ 500,00');
      expect((sheet(el)?.querySelector('gef-money-input input') as HTMLInputElement).value).toContain('123,45');
    });

    it('trocar o mês fecha o painel e carrega com "Carregando"', async () => {
      const { http, el, fixture } = await openPanel();

      button(el, 'Próximo mês').click();
      fixture.detectChanges();

      expect(sheet(el)).toBeNull();
      expect(el.textContent).toContain('Carregando fatura');
      http.expectOne((r) => r.method === 'GET' && r.url.startsWith(`${API}/accounts/2/invoices/`)).flush(invoice());
      http.expectOne((r) => r.url === `${API}/invoices/projection`).flush(projection);
    });

    it('uma releitura mais nova cancela a anterior', async () => {
      const { http, fixture } = await setup();
      const notices = TestBed.inject(NoticeService);
      notices.staleVersion();
      fixture.detectChanges();
      const old = invoiceRequest(http);
      const oldProjection = http.expectOne((r) => r.url === `${API}/invoices/projection`);

      notices.dataChanged();
      fixture.detectChanges();

      expect(old.cancelled).toBe(true);
      expect(oldProjection.cancelled).toBe(true);
      reload(http);
    });

    it('falha na releitura mostra o erro, e "Tentar novamente" libera as ações', async () => {
      const { http, el, fixture } = await settleInvoice();
      invoiceRequest(http).flush({}, { status: 500, statusText: 'Server Error' });
      http.expectOne((r) => r.url === `${API}/invoices/projection`).flush(projection);
      http.match((r) => r.url === `${API}/accounts`).forEach((r) =>
        r.flush([{ id: 2, name: 'Nubank', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, active: true, version: 0 }]),
      );
      http.match((r) => r.url === `${API}/categories`).forEach((r) => r.flush(CATEGORIES));
      fixture.detectChanges();
      await fixture.whenStable();

      expect(el.querySelector('gef-error')).not.toBeNull();
      expect(document.activeElement).toBe(el.querySelector('h1'));
      clickButton(el, 'Tentar novamente');
      reload(http);
      fixture.detectChanges();

      expect(button(el, 'Quitar fatura').getAttribute('aria-disabled')).toBeNull();
    });

    describe('com o "Desfazer" do aviso', () => {
      const partial = invoice({ remaining: '700.00', payments: [{ id: 5, amount: '300.00', paidAt: `${month}-10` }] });
      const undoUrl = `${API}/invoice-payments/5`;
      const settleUrl = `${invoiceUrl()}/payments/settle`;

      /** Paga uma parte (o aviso passa a oferecer "Desfazer"), espera a releitura e abre "Quitar fatura". */
      async function payThenOpenSettle() {
        const ctx = await openPanel();
        type(ctx.el, '[role="dialog"] gef-money-input input', '30000');
        button(ctx.el, 'Confirmar').click();
        ctx.http.expectOne({ method: 'POST', url: `${invoiceUrl()}/payments` }).flush(partial);
        reload(ctx.http, partial);
        ctx.fixture.detectChanges();
        const notices = TestBed.inject(NoticeService);
        const [toast] = notices.toasts();
        button(ctx.el, 'Quitar fatura').click();
        ctx.fixture.detectChanges();
        return { ...ctx, undo: () => notices.runUndo(toast.id) };
      }

      it('fecha o painel no clique, sem deixar quitar com o DELETE em voo', async () => {
        const { http, el, fixture, undo } = await payThenOpenSettle();
        const confirm = button(el, 'Confirmar');

        undo();
        confirm.click();
        fixture.detectChanges();

        http.expectNone({ method: 'POST', url: settleUrl });
        expect(sheet(el)).toBeNull();
        // Uma recarga de fundo que responde antes do DELETE não libera as ações.
        TestBed.inject(NoticeService).dataChanged();
        fixture.detectChanges();
        reload(http, partial);
        fixture.detectChanges();
        expect(button(el, 'Quitar fatura').getAttribute('aria-disabled')).toBe('true');
        button(el, 'Quitar fatura').click();
        fixture.detectChanges();
        expect(sheet(el)).toBeNull();

        http.expectOne({ method: 'DELETE', url: undoUrl }).flush(invoice());
        fixture.detectChanges();
        expect(sheet(el)).toBeNull();
        http.expectNone({ method: 'POST', url: settleUrl });
        reload(http);
        fixture.detectChanges();
        expect(button(el, 'Quitar fatura').getAttribute('aria-disabled')).toBeNull();
      });

      it('falha ao desfazer mostra o erro e libera as ações', async () => {
        const { http, el, fixture, undo } = await payThenOpenSettle();

        undo();
        http.expectOne({ method: 'DELETE', url: undoUrl }).flush({}, { status: 500, statusText: 'Server Error' });
        fixture.detectChanges();

        expect(el.querySelector('[role="alert"]')?.textContent).toContain('erro inesperado');
        expect(button(el, 'Quitar fatura').getAttribute('aria-disabled')).toBeNull();
        button(el, 'Quitar fatura').click();
        fixture.detectChanges();
        expect(sheet(el)).not.toBeNull();
      });

      it('com um pagamento já enviado, o painel fica para mostrar o erro e não reenvia antes da releitura', async () => {
        const { http, el, fixture, undo } = await payThenOpenSettle();
        button(el, 'Confirmar').click();
        const post = http.expectOne({ method: 'POST', url: settleUrl });

        undo();
        http.expectOne({ method: 'DELETE', url: undoUrl }).flush(invoice());
        post.flush({ code: 'INVOICE_BALANCE_VIOLATION', detail: 'Saldo da fatura mudou.' }, { status: 409, statusText: 'Conflict' });
        fixture.detectChanges();

        expect(sheet(el)?.querySelector('[role="alert"]')?.textContent).toContain('Saldo da fatura mudou.');
        button(el, 'Confirmar').click();
        http.expectNone({ method: 'POST', url: settleUrl });
        reload(http);
      });
    });
  });

  describe('no celular (layout compacto)', () => {
    it('mostra os itens em cartões, sem tabela, e a projeção por cartão', async () => {
      const { el } = await setup(invoice(), true);

      expect(el.querySelector('table')).toBeNull();
      const items = el.querySelectorAll('[data-testid="invoice-item"]');
      expect(items).toHaveLength(2);
      expect(items[0].textContent).toContain('Notebook');
      expect(items[0].textContent).toContain('R$ 600,00');
      const projectionCard = el.querySelector('[data-testid="projection-card"]') as HTMLElement;
      expect(projectionCard.textContent).toContain('Nubank');
      expect(projectionCard.textContent).toContain('Comprometido');
      expect(projectionCard.textContent).toContain('R$ 1.000,00');
    });

    it('pagar parte abre o painel inferior e envia o pagamento', async () => {
      const { http, el, fixture } = await setup(invoice(), true);

      clickButton(el, 'Pagar parte');
      fixture.detectChanges();
      const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
      expect(dialog.classList).toContain('gef-sheet');
      expect(dialog.getAttribute('aria-label')).toBe('Pagamento da fatura');
      type(el, '[role="dialog"] gef-money-input input', '30000');
      fixture.detectChanges();
      clickButton(el, 'Confirmar');

      const post = http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments` });
      expect(post.request.body).toEqual({ amount: '300.00', paidAt: todayIso() });
      post.flush(invoice({ remaining: '700.00', paidByInvoicePayments: '300.00' }));
      reload(http, invoice({ remaining: '700.00' }));
    });

    it('abrir um mês da projeção e desfazer pagamento têm rótulos acessíveis', async () => {
      const { el } = await setup(
        invoice({ payments: [{ id: 5, amount: '300.00', paidAt: `${month}-10` }], remaining: '700.00' }),
        true,
      );

      expect(el.querySelector(`button[aria-label="Abrir fatura de Nubank em ${monthLabelBR(month)}"]`)).not.toBeNull();
      const undo = el.querySelector('button[aria-label^="Desfazer pagamento"]') as HTMLButtonElement;
      expect(undo).not.toBeNull();
      expect(undo.className).toContain('gef-btn-sm');
    });

    it('exibe o card de limite do cartão quando a fatura traz creditLimit', async () => {
      const { el } = await setup(
        invoice({ creditLimit: '2000.00', usedLimit: '1200.00', availableLimit: '800.00' }),
      );
      const card = el.querySelector('[data-testid="invoice-credit-limit"]') as HTMLElement;
      expect(card).not.toBeNull();
      expect(card.textContent).toContain('Limite do cartão');
      expect(card.textContent).toContain('R$ 1.200,00');
      expect(card.textContent).toContain('R$ 2.000,00');
      expect(card.textContent).toContain('R$ 800,00');
    });

    it('exibe selo expansível de divisão em item dividido na fatura', async () => {
      const base = invoice();
      const { el, fixture } = await setup(
        invoice({
          items: [
            {
              ...base.items[0],
              splits: [
                { id: 1, categoryId: 1, amount: '400.00', note: 'Hardware' },
                { id: 2, categoryId: 2, amount: '200.00' },
              ],
            },
          ],
        }),
      );
      const badge = el.querySelector('[data-testid="split-badge"]') as HTMLButtonElement;
      expect(badge).not.toBeNull();
      expect(badge.textContent).toContain('2 categorias');
      badge.click();
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="split-details"]')?.textContent).toContain('Hardware');
    });
  });
});

describe('InvoicesPage - toque duplo', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask', 'setImmediate'] });
    jest.setSystemTime(NOW);
  });

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('tocar duas vezes em Confirmar registra o pagamento da fatura uma única vez', async () => {
    const ctx = configureHttpTesting();
    const fixture = TestBed.createComponent(InvoicesPage);
    fixture.detectChanges();
    ctx.flushReference();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    ctx.http.expectOne((r) => r.url === `${API}/accounts/2/invoices/${month}`).flush(invoice());
    ctx.http.expectOne((r) => r.url === `${API}/invoices/projection`).flush(projection);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    clickButton(el, 'Quitar fatura');
    fixture.detectChanges();
    const confirm = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Confirmar') as HTMLButtonElement;
    confirm.click();
    confirm.click();

    ctx.http.expectOne({ method: 'POST', url: `${API}/accounts/2/invoices/${month}/payments/settle` }).flush(invoice({ remaining: '0.00' }));
    ctx.http.expectOne((r) => r.url === `${API}/accounts/2/invoices/${month}`).flush(invoice({ remaining: '0.00' }));
    ctx.http.expectOne((r) => r.url === `${API}/invoices/projection`).flush(projection);
    ctx.flushReference();
  });
});
