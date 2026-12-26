import { APIRequestContext, Locator, Page, expect, test } from '@playwright/test';
import { API, PASSWORD, apiLogin, chooseAction, login, todayIso, uniqueEmail } from './support';

/** Tamanho da página da lista: com ela cheia, o último lançamento fica bem abaixo da dobra. */
const PAGE_SIZE = 25;
const FIXED = 'Aluguel';
const INSTALLMENT = 'Geladeira';

/** Usuário novo com a lista cheia, tudo pela API: a tela só é usada para o que está sendo verificado. */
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
  const store = await post('/accounts', { name: 'Loja', type: 'STORE_CREDIT' });
  const categories = await (await request.get(`${API}/categories`, { headers })).json();
  const categoryId = (categories as { id: number; name: string }[]).find((c) => c.name === 'Alimentação')?.id;

  const month = todayIso().slice(0, 7);
  const create = (description: string, day: number, extra: Record<string, unknown> = {}) => {
    const due = `${month}-${String(day).padStart(2, '0')}`;
    return post('/transaction-groups', {
      recurrenceType: 'VARIABLE', description, totalAmount: '90.00', accountId: bank.id, categoryId, purchaseDate: due, firstDueDate: due, ...extra,
    });
  };
  await post('/tags', { name: 'Viagem', colorHex: '#3B82F6' });
  // A lista vai do vencimento mais recente ao mais antigo: os dois alvos, no dia 1º, ficam no fim dela.
  await create(FIXED, 1, { recurrenceType: 'FIXED' });
  await create(INSTALLMENT, 1, { recurrenceType: 'INSTALLMENT', totalInstallments: 3, accountId: store.id });
  for (let i = 0; i < PAGE_SIZE - 2; i++) {
    await create(`Compra ${i + 1}`, 2 + i);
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

const actionsButton = (page: Page, description: string) => page.getByRole('button', { name: `Ações para ${description}`, exact: true });

async function openList(page: Page, email: string) {
  await login(page, email, PASSWORD);
  await expect(page.getByRole('heading', { name: 'Painel do mês' })).toBeVisible();
  await page.getByRole('link', { name: 'Lançamentos' }).click();
  await expect(page.getByText(`${PAGE_SIZE} lançamento(s)`)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)).toBe(true);
}

test.describe('painel das ações em lista maior que a tela', () => {
  test('abre visível e com o foco, e Cancelar devolve o foco ao lançamento sem mexer na rolagem', async ({ page, request }) => {
    await openList(page, await seed(request));
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });

    // no desktop o foco vai ao campo principal; a antecipação carrega depois de aberta e fica no "Fechar"
    for (const [description, action, field] of [
      [FIXED, 'Pagar', '#paymentDate'],
      [FIXED, 'Editar', '#editDescription'],
      [FIXED, 'Alterar valor daqui', 'gef-money-input input'],
      [INSTALLMENT, 'Antecipar parcelas', 'button[aria-label="Fechar"]'],
    ]) {
      await test.step(`${action} em ${description}`, async () => {
        const button = actionsButton(page, description);
        await button.scrollIntoViewIfNeeded();
        const before = await top(button);

        await chooseAction(page, description, action);
        await expect(dialog).toBeInViewport();
        await expect(dialog.locator(field)).toBeFocused();

        await dialog.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialog).toHaveCount(0);
        await expect(button).toBeFocused();
        expect(Math.abs((await top(button)) - before)).toBeLessThan(3);
      });
    }
  });

  test('Editar foca a descrição, Tab fica no painel e Escape devolve o foco ao lançamento (#78)', async ({ page, request }) => {
    await openList(page, await seed(request));
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    const button = actionsButton(page, FIXED);
    await chooseAction(page, FIXED, 'Editar');
    await expect(dialog.locator('#editDescription')).toBeFocused();

    const inside = () => dialog.evaluate((el) => el.contains(document.activeElement));
    const close = dialog.getByRole('button', { name: 'Fechar' });
    await close.focus();
    await page.keyboard.press('Shift+Tab'); // do primeiro focável vai ao último, sem sair do painel
    await expect(dialog.getByRole('button', { name: 'Salvar' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test('Escape com a lista de tags aberta fecha só a lista, sem perder o que foi digitado', async ({ page, request }) => {
    await openList(page, await seed(request));
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    await chooseAction(page, FIXED, 'Editar');
    await dialog.getByLabel('Descrição').fill('Texto que não pode sumir');
    const tags = dialog.getByRole('textbox', { name: 'Tags' });
    const list = dialog.getByRole('listbox', { name: 'Tags' });
    await tags.click();
    await expect(list.getByRole('option', { name: 'Viagem' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(tags).toBeFocused();
    await expect(dialog.getByLabel('Descrição')).toHaveValue('Texto que não pode sumir');

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('salvar a edição do último lançamento mantém a posição da lista e o foco nele', async ({ page, request }) => {
    await openList(page, await seed(request));
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    const lastRow = page.getByRole('row').last();
    const description = (await lastRow.getByRole('cell').nth(1).locator('p').first().innerText()).trim();
    expect([FIXED, INSTALLMENT]).toContain(description);
    const button = actionsButton(page, description);
    await button.scrollIntoViewIfNeeded();
    const before = await top(button);
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled).toBeGreaterThan(0);

    await chooseAction(page, description, 'Editar');
    await expect(dialog).toBeInViewport();
    await dialog.getByLabel('Descrição').fill('Editado no fim');
    const reloaded = page.waitForResponse((r) => r.url().includes('/transactions?') && r.request().method() === 'GET');
    await dialog.getByRole('button', { name: 'Salvar' }).click();
    await reloaded;

    const renamed = actionsButton(page, 'Editado no fim');
    await expect(renamed).toBeFocused();
    await expect(renamed).toBeInViewport();
    expect(Math.abs((await top(renamed)) - before)).toBeLessThan(3);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  });
});
