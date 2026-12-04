import { expect, test } from '@playwright/test';
import { apiPost, chooseAccount, chooseOption, newUser, openTab, signIn } from './support';

test.describe('modo de manutenção no aplicativo móvel', () => {
  test('exibe o banner de manutenção amigável quando o sistema entra em manutenção', async ({
    page,
    request,
  }) => {
    // Intercepta a consulta de status informando manutenção ativa
    await page.route('**/system/status', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          maintenance: true,
          message: 'Manutenção programada até 14h. Seus dados estão seguros.',
          signupsOpen: true,
        }),
      });
    });

    const user = await newUser(request);
    await signIn(page, user.email);

    // O banner de manutenção deve estar visível com a mensagem do servidor
    const banner = page.getByTestId('maintenance-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Sistema em manutenção');
    await expect(banner).toContainText('Manutenção programada até 14h. Seus dados estão seguros.');
  });

  test('não exibe o banner quando o sistema opera normalmente', async ({ page, request }) => {
    await page.route('**/system/status', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          maintenance: false,
          signupsOpen: true,
        }),
      });
    });

    const user = await newUser(request);
    await signIn(page, user.email);

    const banner = page.getByTestId('maintenance-banner');
    await expect(banner).toHaveCount(0);
  });

  test('lançamento feito durante a manutenção vai para a fila do aparelho e é enviado uma só vez, com a mesma chave, quando o sistema volta', async ({
    page,
    request,
  }) => {
    let inMaintenance = true;
    const keys: (string | undefined)[] = [];

    await page.route('**/system/status', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ maintenance: inMaintenance, message: 'Manutenção programada.', signupsOpen: true }),
      });
    });

    await page.route('**/transaction-groups', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      keys.push(route.request().headers()['idempotency-key']);
      if (inMaintenance) {
        await route.fulfill({
          status: 503,
          contentType: 'application/problem+json',
          headers: { 'Retry-After': '300' },
          body: JSON.stringify({ status: 503, code: 'MAINTENANCE', title: 'Service Unavailable', detail: 'Sistema em manutenção.' }),
        });
      } else {
        await route.continue();
      }
    });

    const user = await newUser(request);
    await apiPost(request, user, '/accounts', { name: 'Carteira', type: 'CASH' });
    await signIn(page, user.email);
    await expect(page.getByTestId('maintenance-banner')).toBeVisible();

    await page.getByRole('link', { name: 'Novo lançamento' }).click();
    await expect(page.getByLabel('Valor', { exact: true })).toBeFocused(); // a tela carrega sob demanda: espera abrir
    await page.keyboard.type('3500');
    await page.getByLabel('Descrição (opcional)').fill('Almoço');
    await chooseAccount(page, page, 'Carteira');
    await chooseOption(page, page, 'Categoria', 'Alimentação');
    await page.getByRole('button', { name: 'Salvar' }).click();

    // A manutenção (503 MAINTENANCE) vai para a fila do aparelho: aviso próprio, volta ao painel, sem alerta de erro.
    await expect(
      page.getByText('Sistema em manutenção. Lançamento guardado no aparelho; será enviado assim que o sistema voltar.'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Painel do mês' })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Sistema em manutenção.' })).toHaveCount(0);
    expect(keys).toHaveLength(1);

    await openTab(page, 'Lançamentos');
    const card = page.getByTestId('transaction-card').filter({ hasText: 'Almoço' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Pendente de envio');

    // A fila sobrevive ao recarregamento do app.
    await page.reload();
    await openTab(page, 'Lançamentos');
    await expect(page.getByTestId('transaction-card').filter({ hasText: 'Almoço' })).toContainText('Pendente de envio');

    // Manutenção encerrada: a fila é enviada, uma única vez, com a MESMA Idempotency-Key da primeira tentativa.
    inMaintenance = false;
    await page.reload();
    await openTab(page, 'Lançamentos');
    await expect(page.getByTestId('transaction-card').filter({ hasText: 'Almoço' })).not.toContainText('Pendente de envio');
    await expect(page.getByTestId('transaction-card').filter({ hasText: 'Almoço' })).toHaveCount(1);

    const succeeded = keys.filter((k) => k !== undefined);
    expect(succeeded.length).toBeGreaterThanOrEqual(2);
    expect(new Set(succeeded).size).toBe(1);
  });
});
