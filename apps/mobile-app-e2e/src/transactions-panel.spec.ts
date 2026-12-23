import { APIRequestContext, Page, expect, test } from '@playwright/test';
import { apiPost, categoryId, chooseAction, newUser, openTab, signIn, todayIso } from './support';

/** Tamanho da página da lista: com ela cheia, o último lançamento fica bem abaixo da dobra. */
const PAGE_SIZE = 25;
/** Vence no dia 1º: a lista vai do vencimento mais recente ao mais antigo, então ele fica no fim dela. */
const LAST = 'Aluguel';

/** Usuário novo com a lista cheia, tudo pela API: a tela só é usada para o que está sendo verificado. */
async function seed(request: APIRequestContext): Promise<string> {
  const user = await newUser(request);
  const bank = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
  const food = await categoryId(request, user, 'Alimentação');
  await apiPost(request, user, '/tags', { name: 'Viagem', colorHex: '#3B82F6' });
  const month = todayIso().slice(0, 7);
  for (let day = 1; day <= PAGE_SIZE; day++) {
    const due = `${month}-${String(day).padStart(2, '0')}`;
    await apiPost(request, user, '/transaction-groups', {
      description: day === 1 ? LAST : `Compra ${day}`, recurrenceType: 'VARIABLE', totalAmount: '90.00',
      accountId: bank.id, categoryId: food, purchaseDate: due, firstDueDate: due,
    });
  }
  return user.email;
}

const card = (page: Page, description: string) => page.getByTestId('transaction-card').filter({ hasText: description });
const actionsButton = (page: Page, description: string) => page.getByRole('button', { name: `Ações para ${description}`, exact: true });
/** No app quem rola é o conteúdo da casca, não a janela. */
const scrollTop = (page: Page) => page.getByRole('main').evaluate((el) => el.scrollTop);

async function openAtTheEnd(page: Page, email: string): Promise<number> {
  await signIn(page, email);
  await openTab(page, 'Lançamentos');
  await expect(page.getByText(`${PAGE_SIZE} lançamento(s)`)).toBeVisible();
  await expect(page.getByTestId('transaction-card').last()).toContainText(LAST);
  await actionsButton(page, LAST).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const scrolled = await scrollTop(page);
  expect(scrolled).toBeGreaterThan(0);
  return scrolled;
}

async function renameLast(page: Page, description: string, newDescription: string) {
  const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
  await chooseAction(page, description, 'Editar');
  await expect(dialog).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Fechar' })).toBeFocused();
  await dialog.getByLabel('Descrição').fill(newDescription);
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe('posição da lista depois de salvar, no celular', () => {
  test('editar o último lançamento mantém a posição da lista e o foco nele', async ({ page, request }) => {
    const before = await openAtTheEnd(page, await seed(request));

    const reloaded = page.waitForResponse((r) => r.url().includes('/transactions?') && r.request().method() === 'GET');
    await renameLast(page, LAST, 'Editado no fim');
    await reloaded;

    await expect(card(page, 'Editado no fim')).toBeVisible();
    await expect(actionsButton(page, 'Editado no fim')).toBeFocused();
    await expect(actionsButton(page, 'Editado no fim')).toBeInViewport();
    expect(await scrollTop(page)).toBe(before);
  });

  test('com a lista lenta depois de salvar, as ações do lançamento esperam o dado do servidor', async ({ page, request }) => {
    await openAtTheEnd(page, await seed(request));
    // Só a releitura da lista demora: passa dos 3 s em que a cópia local responderia.
    await page.route(/\/api\/v1\/transactions\?/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      await route.continue();
    });
    const reloaded = page.waitForResponse((r) => r.url().includes('/transactions?') && r.request().method() === 'GET');
    await renameLast(page, LAST, 'Editado com rede lenta');

    await page.waitForTimeout(4_000);
    await expect(actionsButton(page, LAST)).toHaveAttribute('aria-disabled', 'true');
    await actionsButton(page, LAST).click({ force: true });
    await expect(page.getByRole('menuitem')).toHaveCount(0);

    await reloaded;
    await expect(actionsButton(page, 'Editado com rede lenta')).toBeVisible();
    await expect(actionsButton(page, 'Editado com rede lenta')).not.toHaveAttribute('aria-disabled', 'true');
    await actionsButton(page, 'Editado com rede lenta').click();
    await expect(page.getByRole('menuitem', { name: 'Editar', exact: true })).toBeVisible();
  });

  test('Escape com a lista de tags aberta fecha só a lista, sem perder o que foi digitado', async ({ page, request }) => {
    await openAtTheEnd(page, await seed(request));
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    await chooseAction(page, LAST, 'Editar');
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

  test('salvar sem conexão mantém a posição, e o envio ao reconectar também', async ({ page, request, context }) => {
    const before = await openAtTheEnd(page, await seed(request));
    await context.setOffline(true);

    await renameLast(page, LAST, 'Editado sem rede');

    await expect(card(page, 'Editado sem rede')).toContainText('Pendente de envio');
    await expect(actionsButton(page, 'Editado sem rede')).toBeFocused();
    await expect(actionsButton(page, 'Editado sem rede')).toBeInViewport();
    // a faixa de sem conexão encolhe o conteúdo por cima, mas a rolagem não muda
    expect(await scrollTop(page)).toBe(before);

    await context.setOffline(false);
    await expect(page.getByTestId('offline-banner')).toHaveCount(0, { timeout: 20_000 });
    await expect(card(page, 'Editado sem rede')).not.toContainText('Pendente de envio');
    await expect(actionsButton(page, 'Editado sem rede')).toBeInViewport();
    expect(await scrollTop(page)).toBe(before);
  });
});
