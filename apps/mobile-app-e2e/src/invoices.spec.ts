import { APIRequestContext, Page, expect, test } from '@playwright/test';
import { apiGet, apiPost, categoryId, newUser, openTab, signIn, toApi } from './support';

/** Valor mostrado no cartão de resumo da fatura (rótulo e valor são parágrafos vizinhos). */
const summary = (page: Page, label: string) => page.locator(`p:text-is("${label}") + p`);

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

test.describe('faturas no celular', () => {
  test('paga parte, recusa acima do restante, quita, desfaz o pagamento e abre a projeção', async ({ page, request }) => {
    const user = await newUser(request);
    // fecha dia 1 e vence dia 31 (último dia do mês, mesmo em meses curtos): compras do dia 1 caem na fatura que vence
    // no próprio mês e ela nunca está vencida durante o mês (o item ficaria "Vencido" e não "Pendente")
    const itau = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
    const nubank = await apiPost(request, user, '/accounts', { name: 'Nubank', type: 'CREDIT_CARD', closingDay: 1, dueDay: 31, bankAccountId: itau.id });
    const food = await categoryId(request, user, 'Alimentação');
    for (const [description, amount] of [['Notebook', '60.00'], ['Tênis', '40.00']]) {
      await apiPost(request, user, '/transaction-groups', {
        description, recurrenceType: 'VARIABLE', totalAmount: amount, accountId: nubank.id,
        categoryId: food, purchaseDate: `${currentMonth()}-01`,
      });
    }
    await signIn(page, user.email);

    await openTab(page, 'Faturas');
    await expect(page.getByRole('heading', { name: 'Faturas', exact: true })).toBeVisible();
    await expect(summary(page, 'Total da fatura')).toHaveText('R$ 100,00');
    await expect(page.getByTestId('invoice-item')).toHaveCount(2);

    // pagamento parcial de R$ 30
    await page.getByRole('button', { name: 'Pagar parte' }).click();
    const dialog = page.getByRole('dialog', { name: 'Pagamento da fatura' });
    await dialog.getByLabel('Valor do pagamento').fill('3000');
    await dialog.getByRole('button', { name: 'Confirmar' }).click();
    await expect(summary(page, 'Restante')).toHaveText('R$ 70,00');
    await expect(summary(page, 'Pago')).toHaveText('R$ 30,00');
    // os itens não mudam de status com pagamento parcial
    await expect(page.getByTestId('invoice-item').first()).toContainText('Pend');

    // acima do restante é recusado e o saldo não muda
    await page.getByRole('button', { name: 'Pagar parte' }).click();
    await page.getByRole('dialog', { name: 'Pagamento da fatura' }).getByLabel('Valor do pagamento').fill('8000');
    await page.getByRole('dialog', { name: 'Pagamento da fatura' }).getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('dialog', { name: 'Pagamento da fatura' }).getByRole('button', { name: 'Cancelar' }).click();
    await expect(summary(page, 'Restante')).toHaveText('R$ 70,00');

    // quita o restante: itens passam a pagos
    await page.getByRole('button', { name: 'Quitar fatura' }).click();
    await page.getByRole('dialog', { name: 'Pagamento da fatura' }).getByRole('button', { name: 'Confirmar' }).click();
    await expect(summary(page, 'Restante')).toHaveText('R$ 0,00');
    await expect(page.getByTestId('invoice-item').first()).toContainText('Pago');

    // desfaz o pagamento de quitação: volta para R$ 70,00 e itens pendentes
    await page.getByRole('button', { name: /^Desfazer pagamento de/ }).last().click();
    await expect(page.getByRole('alertdialog')).toContainText('Os itens que ele quitou voltam a pendentes');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Desfazer pagamento' }).click();
    await expect(summary(page, 'Restante')).toHaveText('R$ 70,00');
    await expect(page.getByTestId('invoice-item').first()).toContainText('Pend');

    // projeção das próximas faturas
    const projection = page.getByTestId('projection-card');
    await expect(projection).toContainText('Nubank');
    await expect(projection).toContainText('Comprometido');
  });
});

test.describe('pagamento de fatura sem resposta', () => {
  const REPLAYED = 'Este pagamento já tinha sido enviado; nada foi lançado agora. Confira a lista de pagamentos: se ele não estiver lá, ou se quiser pagar outro igual, registre novamente.';
  const UNCONFIRMED = 'Não foi possível confirmar se o pagamento foi registrado.';

  /** Fatura de R$ 100,00 do mês, aberta na tela. */
  async function openInvoice(page: Page, request: APIRequestContext) {
    const user = await newUser(request);
    const itau = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
    const nubank = await apiPost(request, user, '/accounts', { name: 'Nubank', type: 'CREDIT_CARD', closingDay: 1, dueDay: 31, bankAccountId: itau.id });
    await apiPost(request, user, '/transaction-groups', {
      description: 'Notebook', recurrenceType: 'VARIABLE', totalAmount: '100.00', accountId: nubank.id,
      categoryId: await categoryId(request, user, 'Alimentação'), purchaseDate: `${currentMonth()}-01`,
    });
    await signIn(page, user.email);
    await openTab(page, 'Faturas');
    await expect(summary(page, 'Total da fatura')).toHaveText('R$ 100,00');
    const payments = async () => (await apiGet(request, user, `/accounts/${nubank.id}/invoices/${currentMonth()}`)).payments;
    return { payments };
  }

  /** O servidor aplica o primeiro envio, mas o app recebe `failure`; devolve as chaves enviadas. */
  async function loseFirstResponse(page: Page, pattern: string, failure: 'conexão caída' | 502) {
    const keys: (string | undefined)[] = [];
    await page.route(pattern, async (route) => {
      if (route.request().method() !== 'POST') {
        return route.fallback();
      }
      keys.push(route.request().headers()['idempotency-key']);
      const response = await route.fetch({ url: toApi(route.request().url()) });
      if (keys.length > 1) {
        return route.fulfill({ response });
      }
      // o `response` mantém os cabeçalhos de CORS, senão o navegador entregaria status 0
      return failure === 502 ? route.fulfill({ response, status: 502, body: '' }) : route.abort('connectionreset');
    });
    return keys;
  }

  const sheet = (page: Page) => page.getByRole('dialog', { name: 'Pagamento da fatura' });
  const confirm = (page: Page) => sheet(page).getByRole('button', { name: 'Confirmar' }).click();

  async function payPartial(page: Page, cents: string) {
    await page.getByRole('button', { name: 'Pagar parte' }).click();
    await sheet(page).getByLabel('Valor do pagamento').fill(cents);
    await confirm(page);
  }

  for (const failure of ['conexão caída', 502] as const) {
    test(`parcial com ${failure}: confirmar de novo não paga duas vezes, e um novo parcial igual paga`, async ({ page, request }) => {
      const { payments } = await openInvoice(page, request);
      const keys = await loseFirstResponse(page, '**/api/v1/accounts/*/invoices/*/payments', failure);

      await payPartial(page, '3000');
      await expect(sheet(page).getByRole('alert')).toContainText(UNCONFIRMED);
      // a releitura já mostra o pagamento que o servidor registrou
      await expect(summary(page, 'Restante')).toHaveText('R$ 70,00');
      await confirm(page);

      await expect(page.getByText(REPLAYED)).toBeVisible();
      expect(keys[0]).toBeTruthy();
      expect(keys[1]).toBe(keys[0]);
      expect(await payments()).toHaveLength(1);

      await payPartial(page, '3000');
      await expect(summary(page, 'Restante')).toHaveText('R$ 40,00');
      expect(keys[2]).not.toBe(keys[0]);
      expect(await payments()).toHaveLength(2);
    });
  }

  test('quitação com a resposta perdida: confirmar de novo não dá "já quitada" nem paga duas vezes', async ({ page, request }) => {
    const { payments } = await openInvoice(page, request);
    const keys = await loseFirstResponse(page, '**/api/v1/accounts/*/invoices/*/payments/settle', 'conexão caída');

    await page.getByRole('button', { name: 'Quitar fatura' }).click();
    await confirm(page);
    await expect(sheet(page).getByRole('alert')).toContainText(UNCONFIRMED);
    await confirm(page);

    await expect(page.getByText(REPLAYED)).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
    await expect(summary(page, 'Restante')).toHaveText('R$ 0,00');
    await expect(page.getByText('já está quitada')).toHaveCount(0);
    expect(keys[1]).toBe(keys[0]);
    expect(await payments()).toHaveLength(1);
  });
});
