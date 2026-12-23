import { APIRequestContext, Locator, Page, expect, test } from '@playwright/test';
import { API, PASSWORD, apiLogin, login, todayIso, uniqueEmail } from './support';

const ITEMS = 20;

/** Cartão com a fatura do mês maior que a tela, tudo pela API: a tela só é usada para o que está sendo verificado. */
async function seed(request: APIRequestContext): Promise<string> {
  const email = uniqueEmail();
  const registered = await request.post(`${API}/auth/register`, { data: { email, password: PASSWORD } });
  expect(registered.ok()).toBe(true);
  const headers = { Authorization: `Bearer ${await apiLogin(request, email)}` };
  const post = async (path: string, data: unknown) => {
    const response = await request.post(`${API}${path}`, { headers, data });
    expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
    return response.json();
  };
  const bank = await post('/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
  // fecha dia 1 e vence dia 31: as compras do dia 1 caem na fatura do próprio mês
  const card = await post('/accounts', { name: 'Nubank', type: 'CREDIT_CARD', closingDay: 1, dueDay: 31, bankAccountId: bank.id });
  const categories = await (await request.get(`${API}/categories`, { headers })).json();
  const categoryId = (categories as { id: number; name: string }[]).find((c) => c.name === 'Alimentação')?.id;
  const purchaseDate = `${todayIso().slice(0, 7)}-01`;
  for (let i = 1; i <= ITEMS; i++) {
    await post('/transaction-groups', {
      recurrenceType: 'VARIABLE', description: `Compra ${i}`, totalAmount: '10.00', accountId: card.id, categoryId, purchaseDate,
    });
  }
  return email;
}

async function top(target: Locator): Promise<number> {
  const box = await target.boundingBox();
  if (!box) {
    throw new Error('Elemento sem posição na tela');
  }
  return box.y;
}

const invoiceReload = (page: Page) =>
  page.waitForResponse((r) => /\/accounts\/\d+\/invoices\/\d{4}-\d{2}$/.test(r.url()) && r.request().method() === 'GET');

test.describe('painel de pagamento da fatura', () => {
  test('Cancelar e salvar mantêm a posição da tela e o foco; quitar leva o foco ao título', async ({ page, request }) => {
    const email = await seed(request);
    await login(page, email, PASSWORD);
    await expect(page.getByRole('heading', { name: 'Painel do mês' })).toBeVisible();
    await page.getByRole('link', { name: 'Faturas' }).click();
    await expect(page.getByRole('row', { name: /Compra 1\b/ })).toBeVisible();

    const dialog = page.getByRole('dialog', { name: 'Pagamento da fatura' });
    const pay = page.getByRole('button', { name: 'Pagar parte' });
    // afastado do topo: a barra fixa cobriria o botão, e o clique do Playwright rolaria a página para alcançá-lo
    await pay.evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -150);
    });
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled).toBeGreaterThan(0);
    const before = await top(pay);

    await pay.click();
    await expect(dialog).toBeInViewport();
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(pay).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);

    await pay.click();
    await dialog.getByLabel('Valor do pagamento').fill('3000');
    const reloaded = invoiceReload(page);
    await dialog.getByRole('button', { name: 'Confirmar' }).click();
    await reloaded;
    await expect(page.getByRole('heading', { name: 'Pagamentos da fatura' })).toBeVisible();
    await expect(pay).not.toHaveAttribute('aria-disabled', 'true');
    await expect(pay).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    expect(Math.abs((await top(pay)) - before)).toBeLessThan(3);

    await page.getByRole('button', { name: 'Quitar fatura' }).click();
    const settled = invoiceReload(page);
    await dialog.getByRole('button', { name: 'Confirmar' }).click();
    await settled;
    await expect(page.getByRole('button', { name: 'Quitar fatura' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Faturas', exact: true })).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });
});
