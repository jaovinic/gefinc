import { Locator, Page, expect, test } from '@playwright/test';
import { apiGet, apiPost, categoryId, newUser, openFromMore, openTab, signIn } from './support';

const currentMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};

/** "2026-11" -> "nov/2026", no mesmo formato do app. */
const monthLabel = (iso: string) => {
  const [year, month] = iso.split('-');
  return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(month) - 1]}/${year}`;
};

/** "1380.50" -> "R$ 1.380,50", no mesmo formato do app. */
const brl = (value: string) => {
  const negative = value.startsWith('-');
  const [int, dec] = value.replace('-', '').split('.');
  return `${negative ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
};

const indicator = (page: Page, id: string) => page.locator(`[data-indicator="${id}"]`);

async function seed(request: Parameters<typeof newUser>[0]) {
  const user = await newUser(request);
  const itau = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
  const nubank = await apiPost(request, user, '/accounts', { name: 'Nubank', type: 'CREDIT_CARD', closingDay: 1, dueDay: 28, bankAccountId: itau.id });
  const food = await categoryId(request, user, 'Alimentação');
  const leisure = await categoryId(request, user, 'Lazer');
  const month = currentMonth();
  const base = { recurrenceType: 'VARIABLE', purchaseDate: `${month}-01` };
  await apiPost(request, user, '/transaction-groups', { ...base, description: 'Mercado', totalAmount: '150.00', accountId: itau.id, categoryId: food, firstDueDate: `${month}-02` });
  await apiPost(request, user, '/transaction-groups', { ...base, description: 'Cinema', totalAmount: '40.00', accountId: itau.id, categoryId: leisure, firstDueDate: `${month}-27` });
  await apiPost(request, user, '/transaction-groups', { ...base, description: 'Tênis', totalAmount: '210.50', accountId: nubank.id, categoryId: food });
  return { user, month };
}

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

test.describe('painel e fluxo de caixa no celular', () => {
  test('indicadores, gráficos e legendas batem com os valores da API (mesmos do web)', async ({ page, request }) => {
    const { user, month } = await seed(request);
    await signIn(page, user.email);

    const api = await apiGet(request, user, `/dashboard?month=${month}`);
    await expect(indicator(page, 'total-month')).toContainText(brl(api.totalMonth));
    await expect(indicator(page, 'to-due')).toContainText(brl(api.totalToDue));
    await expect(indicator(page, 'paid')).toContainText(brl(api.totalPaid));
    await expect(indicator(page, 'overdue')).toContainText(brl(api.overdueTotal));

    // os gráficos só carregam quando chegam à tela (@defer on viewport): rola até cada um
    await page.getByRole('heading', { name: 'Gastos por categoria' }).scrollIntoViewIfNeeded();
    const categories = page.getByLabel('Legenda do gráfico por categoria');
    for (const c of api.byCategory as { name: string; amount: string }[]) {
      await expect(categories).toContainText(c.name);
      await expect(categories).toContainText(brl(c.amount));
    }
    await page.getByRole('heading', { name: 'Distribuição por cartão' }).scrollIntoViewIfNeeded();
    const cards = page.getByLabel('Legenda do gráfico por cartão');
    for (const c of api.byCard as { name: string; amount: string }[]) {
      await expect(cards).toContainText(c.name);
      await expect(cards).toContainText(brl(c.amount));
    }
    await expect(page.getByRole('link', { name: 'Novo lançamento' })).toBeVisible();
  });

  test('trocar de mês atualiza tudo; mês vazio mostra o atalho para criar o primeiro lançamento', async ({ page, request }) => {
    const { user } = await seed(request);
    await signIn(page, user.email);
    await expect(indicator(page, 'total-month')).toBeVisible();

    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByText('Sem lançamentos neste mês')).toBeVisible();

    await page.getByRole('link', { name: 'Ir para lançamentos' }).click();
    await expect(page.getByRole('heading', { name: 'Lançamentos' })).toBeVisible();
  });

  test('o painel reflete na hora um pagamento feito em Lançamentos', async ({ page, request }) => {
    const { user, month } = await seed(request);
    await signIn(page, user.email);
    await expect(indicator(page, 'paid')).toContainText('R$ 0,00');

    await openTab(page, 'Lançamentos');
    await page.getByRole('button', { name: 'Ações para Mercado' }).click();
    await page.getByRole('menuitem', { name: 'Pagar', exact: true }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByTestId('transaction-card').filter({ hasText: 'Mercado' })).toContainText('Pago');

    await openTab(page, 'Painel');
    const api = await apiGet(request, user, `/dashboard?month=${month}`);
    expect(api.totalPaid).toBe('150.00');
    await expect(indicator(page, 'paid')).toContainText(brl(api.totalPaid));
  });

  test('fluxo de caixa: um cartão por mês com receitas, despesas e saldo residual da API', async ({ page, request }) => {
    const { user, month } = await seed(request);
    await signIn(page, user.email);

    await openFromMore(page, 'Fluxo de caixa');
    await expect(page.getByRole('heading', { name: 'Fluxo de caixa' })).toBeVisible();
    await expect(page.getByTestId('cashflow-card')).toHaveCount(12);

    const api = (await apiGet(request, user, `/cashflow?from=${month}&months=12`)) as {
      month: string; expectedIncome: string; expectedExpense: string; residual: string;
    }[];
    const first = page.getByTestId('cashflow-card').first();
    await expect(first).toContainText(monthLabel(api[0].month));
    await expect(first).toContainText(brl(api[0].expectedExpense));
    await expect(first).toContainText(brl(api[0].residual));
  });

  test('cartão Metas identifica a meta em 320 e 360 px (#79)', async ({ page, request }, testInfo) => {
    const user = await newUser(request);
    await injectGoals(page);
    await signIn(page, user.email);
    const card = page.getByTestId('dashboard-goals');
    const short = card.locator('[data-dashboard-goal="1"]');
    const long = card.locator('[data-dashboard-goal="2"]');

    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(short).toContainText('Prazo vencido');
      await expect(short).toContainText('R$ 100.000,00 / R$ 100.000,00');
      expect(await measureGoal(short)).toMatchObject({ truncated: false, valuesOneLine: true, pageScroll: 0 });
      const cut = await measureGoal(long);
      expect(cut).toMatchObject({ truncated: true, valuesOneLine: true, pageScroll: 0 });
      expect(cut.unused).toBeLessThan(1);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await card.screenshot({ path: testInfo.outputPath(`mobile-${width}-${colorScheme}.png`) });
      }
    }
  });
});
