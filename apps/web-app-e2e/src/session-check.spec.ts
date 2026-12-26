import { Page, expect, test } from '@playwright/test';
import { register, uniqueEmail } from './support';

const REFRESH = '**/api/v1/auth/refresh';

const heading = (page: Page) => page.getByRole('heading', { name: 'Não foi possível verificar sua sessão' });
const notice = (page: Page) => page.locator('gef-error [data-variant]');

/** O access token fica só em memória: recarregar uma rota força a renovação da sessão. */
test.describe('sessão não verificada na abertura', () => {
  test.beforeEach(async ({ page }) => {
    await register(page, uniqueEmail());
  });

  test('sem rede mostra o aviso no endereço pedido; "Tentar novamente" abre a tela', async ({ page }) => {
    await page.route(REFRESH, (route) => route.abort());
    await page.goto('/transactions');

    await expect(heading(page)).toBeVisible();
    await expect(notice(page)).toHaveAttribute('data-variant', 'offline');
    await expect(notice(page)).toContainText('Sem conexão');
    await expect(page).toHaveURL(/\/transactions$/);

    // Recarregar tenta de novo na mesma tela.
    await page.reload();
    await expect(heading(page)).toBeVisible();
    await expect(page).toHaveURL(/\/transactions$/);

    await page.unroute(REFRESH);
    await page.getByRole('button', { name: 'Tentar novamente' }).click();

    await expect(page.getByRole('heading', { name: 'Lançamentos', level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/transactions$/);
  });

  test('erro do servidor usa o aviso de erro, sem ir ao login', async ({ page }) => {
    await page.route(REFRESH, (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto('/transactions');

    await expect(heading(page)).toBeVisible();
    await expect(notice(page)).toHaveAttribute('data-variant', 'error');
    await expect(page).toHaveTitle('Verificar sessão — GEFINC');
    await expect(page).toHaveURL(/\/transactions$/);
  });

  test('sessão recusada leva ao login', async ({ page }) => {
    await page.route(REFRESH, (route) => route.fulfill({ status: 401, json: {} }));
    await page.goto('/transactions');

    await expect(page).toHaveURL(/\/login$/);
  });

  test('rota pública abre mesmo sem conseguir renovar', async ({ page }) => {
    await page.route(REFRESH, (route) => route.abort());
    await page.goto('/privacidade');

    await expect(page.getByRole('heading', { name: 'Privacidade', level: 1 })).toBeVisible();
    await expect(heading(page)).toHaveCount(0);
  });
});
