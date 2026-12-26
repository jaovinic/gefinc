import { Locator, Page, expect, test } from '@playwright/test';
import { createAccount, register, todayIso, uniqueEmail, chooseAccount, chooseOption, fillDate } from './support';

/** Metas injetadas na resposta do painel: a API recusa prazo passado, então "Prazo vencido" não dá para semear (#79). */
const LONG_NAME = 'Viagem da família inteira para o litoral do Nordeste em 2027';
const goal = { icon: 'shield', colorHex: null, targetAmount: '100000.00', currentAmount: '100000.00', progressPercent: 100, targetDate: '2026-01-31' };
const goalsSummary = {
  activeCount: 2,
  totalTarget: '200000.00',
  totalSaved: '200000.00',
  overallProgressPercent: 100,
  topGoals: [
    { ...goal, id: 1, name: 'Reserva', paceStatus: 'OVERDUE' },
    { ...goal, id: 2, name: LONG_NAME, paceStatus: 'ON_TRACK' },
  ],
};

async function injectGoals(page: Page) {
  await page.route(/\/api\/v1\/dashboard(\?|$)/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), goalsSummary } });
  });
}

/** Mede a linha do nome: se cortou, a folga entre o nome e o espaço que sobra na linha; e se os valores quebraram. */
const measureGoal = (row: Locator) =>
  row.evaluate((li) => {
    const [head, detail] = Array.from(li.children) as HTMLElement[];
    const [icon, name, percent] = Array.from(head.children) as HTMLElement[];
    const values = detail.lastElementChild as HTMLElement;
    const width = (el: Element) => el.getBoundingClientRect().width;
    const gaps = 2 * parseFloat(getComputedStyle(head).columnGap);
    return {
      truncated: name.scrollWidth > name.clientWidth,
      unused: Math.abs(width(head) - width(icon) - width(percent) - gaps - width(name)),
      valuesOneLine: values.getBoundingClientRect().height < 1.5 * parseFloat(getComputedStyle(values).lineHeight),
      pageScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

test('fatura do cartão com pagamento parcial e conferência dos totais do painel', async ({ page }) => {
  const today = todayIso();
  const firstOfMonth = `${today.slice(0, 7)}-01`; // dia 1 está antes do fechamento (dia 10): a fatura vence neste mês

  await register(page, uniqueEmail());
  await createAccount(page, 'Itaú', 'CHECKING');
  // vencimento no dia 31: a fatura vence sempre no último dia do mês (o sistema limita ao fim de meses curtos),
  // nunca antes de hoje; assim a fatura restante não vira "atrasada" em nenhum dia do mês
  await createAccount(page, 'Nubank', 'CREDIT_CARD', { closing: 10, due: 31 });
  await page.getByRole('link', { name: 'Lançamentos' }).click();

  const form = page.locator('gef-group-form');
  async function add(description: string, account: string, category: string, cents: string, purchase: string, due?: string) {
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    await form.getByLabel('Descrição ou loja').fill(description);
    await chooseAccount(page, form, account);
    await chooseOption(page, form, 'Categoria', category);
    await form.getByLabel('Valor').fill(cents);
    await fillDate(form.getByLabel('Data da compra'), purchase);
    if (due) {
      await fillDate(form.getByLabel(/vencimento/i), due);
      // avulso de hoje oferece "dar baixa hoje" (ligado por padrão): este teste cobre o fluxo pendente
      await form.getByLabel('Já paguei, dar baixa hoje').uncheck();
    }
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(form).toHaveCount(0);
  }

  await add('Mercado', 'Itaú', 'Alimentação', '15000', today, today); // R$ 150,00 pendente
  await add('Cinema', 'Itaú', 'Lazer', '9000', today, today); // R$ 90,00, será pago
  await add('Mouse', 'Nubank', 'Compras', '10000', firstOfMonth); // R$ 100,00 na fatura do mês

  await page.getByRole('button', { name: 'Ações para Cinema' }).click();
  await page.getByRole('menuitem', { name: 'Pagar', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('row', { name: /Cinema/ })).toContainText('Pago');

  // fatura do cartão: pagamento parcial de R$ 30,00
  await page.getByRole('link', { name: 'Faturas' }).click();
  await expect(page.getByText('R$ 100,00').first()).toBeVisible();
  await page.getByRole('button', { name: 'Pagar parte' }).click();
  await page.getByRole('dialog').getByLabel('Valor do pagamento').fill('3000');
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Pagamentos da fatura')).toBeVisible();
  await expect(page.getByText('R$ 70,00').first()).toBeVisible(); // restante

  // painel: 150 + 90 + 100 = 340 no mês; pago = Cinema 90 + 30 da fatura
  await page.getByRole('link', { name: 'Painel', exact: true }).click();
  await expect(page.locator('[data-indicator="total-month"]')).toContainText('R$ 340,00');
  await expect(page.locator('[data-indicator="paid"]')).toContainText('R$ 120,00');
  await expect(page.locator('[data-indicator="to-due"]')).toContainText('A pagar');
  await expect(page.locator('[data-indicator="to-receive"]')).toContainText('R$ 0,00'); // sem receitas no mês
  await expect(page.locator('[data-indicator="overdue"]')).toContainText('R$ 0,00');
  // saldo das contas: o Cinema (90) e o pagamento parcial da fatura (30), ligada ao Itaú, saem da conta
  await expect(page.locator('[data-indicator="balance-total"]')).toContainText('-R$ 120,00');
  await expect(page.getByTestId('account-balance').filter({ hasText: 'Itaú' })).toContainText('-R$ 120,00');
  // os gráficos só são montados quando entram na tela (@defer on viewport): rola até cada um antes de conferir
  await page.getByRole('heading', { name: 'Gastos por categoria' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('img', { name: /^Gastos por categoria/ })).toHaveCount(1); // rosca por categoria
  await page.getByRole('heading', { name: 'Distribuição por cartão' }).scrollIntoViewIfNeeded();
  await expect(page.getByTestId('card-share-row')).toHaveCount(1); // barras por cartão (HTML)
  await expect(page.getByLabel('Legenda do gráfico por cartão')).toContainText('Nubank');
  await expect(page.getByLabel('Legenda do gráfico por categoria')).toContainText('Alimentação');
});

test('cartão Metas identifica a meta no desktop e na janela estreita (#79)', async ({ page }, testInfo) => {
  await injectGoals(page);
  await register(page, uniqueEmail());
  const card = page.getByTestId('dashboard-goals');
  const short = card.locator('[data-dashboard-goal="1"]');

  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(short).toContainText('Prazo vencido');
    expect(await measureGoal(short)).toMatchObject({ truncated: false, valuesOneLine: true, pageScroll: 0 });
    const long = await measureGoal(card.locator('[data-dashboard-goal="2"]'));
    expect(long).toMatchObject({ truncated: width === 360, valuesOneLine: true, pageScroll: 0 });
    expect(long.unused).toBeLessThan(1);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await card.screenshot({ path: testInfo.outputPath(`web-${width}-${colorScheme}.png`) });
    }
  }
});
