import { APIRequestContext, Page, expect, test } from '@playwright/test';
import { installNativeDoubles } from './native-doubles';
import { APP_API, apiPost, categoryId, expireToken, newUser, openTab, signIn, todayIso, TestUser } from './support';

const card = (page: Page, description: string) => page.getByTestId('transaction-card').filter({ hasText: description });

/** Chaves guardadas na cópia local (IndexedDB do app). */
const cachedKeys = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'gefinc-cache')) {
      return [] as string[];
    }
    return new Promise<string[]>((resolve, reject) => {
      const open = indexedDB.open('gefinc-cache');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains('entries')) {
          resolve([]);
          return;
        }
        const request = db.transaction('entries').objectStore('entries').getAllKeys();
        request.onsuccess = () => resolve(request.result as string[]);
        request.onerror = () => reject(request.error);
      };
    });
  });

const transactionKeys = async (page: Page) => (await cachedKeys(page)).filter((key) => key.includes('/transactions?'));

async function addExpense(request: APIRequestContext, user: TestUser, accountId: number, description: string) {
  await apiPost(request, user, '/transaction-groups', {
    description, recurrenceType: 'VARIABLE', totalAmount: '150.00', accountId,
    categoryId: await categoryId(request, user, 'Alimentação'), purchaseDate: todayIso(), firstDueDate: todayIso(),
  });
}

/** Entra, visita os lançamentos (para haver cópia) e volta ao painel. */
async function openWithCopy(page: Page, request: APIRequestContext) {
  const user = await newUser(request);
  const account = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
  await addExpense(request, user, account.id, 'Mercado');
  await installNativeDoubles(page, { network: { connected: true } });
  await signIn(page, user.email);
  await openTab(page, 'Lançamentos');
  await expect(card(page, 'Mercado')).toBeVisible();
  await expect.poll(async () => (await transactionKeys(page)).length).toBeGreaterThan(0);
  await openTab(page, 'Painel');
  return { user, accountId: account.id as number };
}

test.describe('renovação da sessão', () => {
  test('sem rede na renovação, a cópia aparece e a sessão continua', async ({ page, request }) => {
    const { user, accountId } = await openWithCopy(page, request);
    const refreshFailed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/auth/refresh'));

    await expireToken(page, 'sem rede');
    await openTab(page, 'Lançamentos');
    await refreshFailed;

    await expect(card(page, 'Mercado')).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
    expect((await transactionKeys(page)).length).toBeGreaterThan(0);

    await page.unroute(`${APP_API}/**`);
    await addExpense(request, user, accountId, 'Padaria');
    await openTab(page, 'Painel');
    await openTab(page, 'Lançamentos');
    await expect(card(page, 'Padaria')).toBeVisible();
  });

  test('renovação recusada leva ao login e apaga a cópia', async ({ page, request }) => {
    await openWithCopy(page, request);

    await expireToken(page, 'recusada');
    await openTab(page, 'Lançamentos');

    await expect(page).toHaveURL(/\/login/);
    await expect.poll(async () => (await cachedKeys(page)).length).toBe(0);
  });
});
