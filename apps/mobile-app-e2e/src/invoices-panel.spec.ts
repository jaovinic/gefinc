import { APIRequestContext, Locator, Page, expect, test } from '@playwright/test';
import { apiPost, categoryId, newUser, openTab, signIn, todayIso } from './support';

const ITEMS = 20;

/** Cartão com a fatura do mês maior que a tela, tudo pela API: a tela só é usada para o que está sendo verificado. */
async function seed(request: APIRequestContext): Promise<string> {
  const user = await newUser(request);
  const bank = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
  // fecha dia 1 e vence dia 31: as compras do dia 1 caem na fatura do próprio mês
  const card = await apiPost(request, user, '/accounts', { name: 'Nubank', type: 'CREDIT_CARD', closingDay: 1, dueDay: 31, bankAccountId: bank.id });
  const food = await categoryId(request, user, 'Alimentação');
  const purchaseDate = `${todayIso().slice(0, 7)}-01`;
  for (let i = 1; i <= ITEMS; i++) {
    await apiPost(request, user, '/transaction-groups', {
      description: `Compra ${i}`, recurrenceType: 'VARIABLE', totalAmount: '10.00', accountId: card.id, categoryId: food, purchaseDate,
    });
  }
  return user.email;
}

async function top(target: Locator): Promise<number> {
  const box = await target.boundingBox();
  if (!box) {
    throw new Error('Elemento sem posição na tela');
  }
  return box.y;
}

/** No app quem rola é o conteúdo da casca, não a janela. */
const scrollTop = (page: Page) => page.locator('main.gef-shell-main').evaluate((el) => el.scrollTop);
const invoiceReload = (page: Page) =>
  page.waitForResponse((r) => /\/accounts\/\d+\/invoices\/\d{4}-\d{2}$/.test(r.url()) && r.request().method() === 'GET');

test.describe('painel de pagamento da fatura no celular', () => {
  test('Cancelar e salvar mantêm a posição da tela e o foco; quitar leva o foco ao título', async ({ page, request }) => {
    await signIn(page, await seed(request));
    await openTab(page, 'Faturas');
    await expect(page.getByTestId('invoice-item')).toHaveCount(ITEMS);

    const dialog = page.getByRole('dialog', { name: 'Pagamento da fatura' });
    const pay = page.getByRole('button', { name: 'Pagar parte' });
    await pay.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    const scrolled = await scrollTop(page);
    expect(scrolled).toBeGreaterThan(0);
    const before = await top(pay);

    await pay.click();
    await expect(dialog).toBeInViewport();
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(pay).toBeFocused();
    expect(await scrollTop(page)).toBe(scrolled);

    await pay.click();
    await dialog.getByLabel('Valor do pagamento').fill('3000');
    const reloaded = invoiceReload(page);
    await dialog.getByRole('button', { name: 'Confirmar' }).click();
    await reloaded;
    await expect(page.getByRole('heading', { name: 'Pagamentos da fatura' })).toBeVisible();
    await expect(pay).not.toHaveAttribute('aria-disabled', 'true');
    await expect(pay).toBeFocused();
    expect(await scrollTop(page)).toBe(scrolled);
    expect(Math.abs((await top(pay)) - before)).toBeLessThan(3);

    await page.getByRole('button', { name: 'Quitar fatura' }).click();
    const settled = invoiceReload(page);
    await dialog.getByRole('button', { name: 'Confirmar' }).click();
    await settled;
    await expect(page.getByRole('button', { name: 'Quitar fatura' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Faturas', exact: true })).toBeFocused();
    expect(await scrollTop(page)).toBeGreaterThan(0);
  });
});
