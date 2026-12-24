import { expect, test } from '@playwright/test';
import { newUser, openMore, signIn } from './support';

const DESKTOP = 'http://localhost:4200';

/**
 * Issue #77: o cookie `gefinc_view=desktop` é gravado no clique, antes de o navegador pedir a página desktop, para
 * a borda não redirecionar de volta os arquivos que a página carrega depois.
 */
test.use({ viewport: { width: 540, height: 1170 } });

test('tocar em "Versão Desktop" já leva o cookie na requisição da página desktop', async ({ page, request }) => {
  const user = await newUser(request);
  await signIn(page, user.email);
  // O web-app não precisa estar no ar: a resposta é simulada, para que só o app móvel possa ter gravado o cookie.
  let sent: string | undefined;
  await page.context().route(`${DESKTOP}/**`, async (route) => {
    sent ??= (await route.request().allHeaders())['cookie'];
    await route.fulfill({ contentType: 'text/html', body: '<h1>desktop</h1>' });
  });
  const more = await openMore(page);

  await more.getByRole('link', { name: 'Versão Desktop' }).click();

  await expect(page).toHaveURL(`${DESKTOP}/?view=desktop`);
  await expect(page.getByRole('heading', { name: 'desktop' })).toBeVisible();
  expect(sent).toContain('gefinc_view=desktop');
});
