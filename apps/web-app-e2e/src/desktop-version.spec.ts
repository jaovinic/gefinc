import { Locator, Page, expect, test } from '@playwright/test';
import { register, uniqueEmail } from './support';

/** "Versão Desktop" aberta no celular (issue #77): a interface abre e a tela nunca fica em branco. */
const PHONE = {
  viewport: { width: 540, height: 1170 },
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};
const BOOT_TIMEOUT_MS = 15_000;

test.use(PHONE);

const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Aborta todo script do app, como no redirecionamento que devolvia HTML no lugar dos arquivos. */
async function blockScripts(page: Page) {
  await page.route('**/*', (route) => (route.request().resourceType() === 'script' ? route.abort() : route.fallback()));
}

const height = async (target: Locator) => (await target.boundingBox())?.height ?? 0;

const FAILED = { role: 'alert', text: 'Não foi possível abrir o GEFINC.' } as const;
const SLOW = { role: 'status', text: 'Está demorando mais que o normal.' } as const;

async function expectOrientation(page: Page, message: typeof FAILED | typeof SLOW) {
  const orientation = page.locator('#gef-boot-fallback');
  await expect(orientation.getByRole(message.role)).toHaveText(message.text);
  await expect(orientation.locator('p:visible')).toHaveCount(1);
  const reload = orientation.getByRole('button', { name: 'Recarregar' });
  const mobile = orientation.getByRole('link', { name: 'Abrir versão para celular' });
  await expect(mobile).toHaveAttribute('href', 'https://m.gefinc.tech');
  // As alturas vêm da folha de estilo, que pode chegar depois do documento.
  await expect.poll(() => height(reload)).toBeGreaterThanOrEqual(44);
  await expect.poll(() => height(mobile)).toBeGreaterThanOrEqual(44);
}

test.describe('versão desktop no celular', () => {
  test('abre a tela de entrada, limpa o view da URL e grava o cookie', async ({ page, context }) => {
    await page.goto('/?view=desktop');

    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/view=desktop/);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    const cookie = (await context.cookies()).find((c) => c.name === 'gefinc_view');
    expect(cookie?.value).toBe('desktop');
  });

  test('logado, o menu vira gaveta e oferece "Versão mobile"', async ({ page }) => {
    await page.goto('/?view=desktop');
    await register(page, uniqueEmail());

    await page.getByRole('button', { name: 'Abrir menu' }).click();

    const drawer = page.getByRole('dialog', { name: 'Menu' });
    await expect(drawer.getByRole('button', { name: 'Versão mobile' })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });

  for (const [scheme, background] of [
    ['dark', 'rgb(9, 13, 22)'],
    ['light', 'rgb(243, 246, 251)'],
  ] as const) {
    test.describe(`tema ${scheme === 'dark' ? 'escuro' : 'claro'}`, () => {
      test.use({ colorScheme: scheme });

      test('com os scripts bloqueados mostra a orientação', async ({ page }) => {
        await blockScripts(page);

        await page.goto('/?view=desktop');

        await expectOrientation(page, FAILED);
        await expect(page.getByText('Carregando…')).toBeHidden();
        await expect(page.locator('body')).toHaveCSS('background-color', background);
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        await page.setViewportSize({ width: 360, height: 800 });
        await expectOrientation(page, FAILED);
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      });
    });
  }

  test('com a API sem responder mostra o carregamento e depois a orientação', async ({ page }) => {
    await page.clock.install();
    await page.route('**/auth/refresh', () => undefined); // a requisição fica pendente
    const refresh = page.waitForRequest('**/auth/refresh');

    await page.goto('/?view=desktop');
    await refresh;

    await expect(page.getByText('Carregando…')).toBeVisible();
    await expect(page.locator('#gef-boot-fallback')).toBeHidden();
    await page.clock.fastForward(BOOT_TIMEOUT_MS);

    await expectOrientation(page, SLOW);
    await expect(page.getByText('Carregando…')).toBeVisible();
  });
});
