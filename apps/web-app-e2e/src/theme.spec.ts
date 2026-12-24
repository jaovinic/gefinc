import AxeBuilder from '@axe-core/playwright';
import { APIRequestContext, Page, expect, test } from '@playwright/test';
import { API, apiLogin, createAccount, register, todayIso, uniqueEmail, chooseOption } from './support';

const rgb = (r: number, g: number, b: number) => `rgb(${r}, ${g}, ${b})`;
const THEME_KEY = 'gefinc.ui.theme';
const GLASS_KEY = 'gefinc.ui.glass';
const glass = (page: Page) => page.evaluate(() => document.documentElement.dataset['glass']);
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset['theme']);

async function violations(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
}

/**
 * Exige que o axe tenha conseguido medir o contraste de `selector`: sobre fundo translúcido ou gradiente ele pode
 * responder "inconclusivo", que não aparece em `violations` e daria um verde falso.
 */
async function contrastProblems(page: Page, selector: string) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const result = await new AxeBuilder({ page }).include(selector).withRules(['color-contrast']).analyze();
  const problems = [...result.violations, ...result.incomplete].map((v) => `${v.id}: ${v.nodes[0]?.failureSummary ?? selector}`);
  if (problems.length === 0 && !result.passes.some((rule) => rule.id === 'color-contrast')) {
    problems.push(`color-contrast não avaliado em ${selector}`);
  }
  return problems;
}

async function boxOf(page: Page, testId: string) {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) {
    throw new Error(`${testId}: sem caixa visível`);
  }
  return box;
}

/** Cartão no celular, tabela a partir de 768px: os dois valores de metas do mês, e a tabela sem rolagem própria. */
async function expectGoalMovements(page: Page, label: string, width: number) {
  if (width < 768) {
    await expect(page.getByTestId('cashflow-goal-deposits').first(), label).toContainText('R$ 400,00');
    await expect(page.getByTestId('cashflow-goal-withdrawals').first(), label).toContainText('R$ 150,00');
    return;
  }
  const cells = page.locator('table tbody tr').first().locator('td');
  await expect(cells.nth(4), `${label}: guardado em metas`).toContainText('R$ 400,00');
  await expect(cells.nth(5), `${label}: resgatado de metas`).toContainText('R$ 150,00');
  const wrapper = page.locator('table[aria-label^="Projeção mensal"]').locator('xpath=..');
  expect(await wrapper.evaluate((el) => el.scrollWidth - el.clientWidth), `${label}: rolagem na tabela`).toBeLessThanOrEqual(0);
}

test.describe('tema claro e escuro (web)', () => {
  test('o alternador da barra do topo percorre Claro, Escuro e Sistema e a escolha persiste', async ({ page }) => {
    await register(page, uniqueEmail());
    const toggle = page.getByRole('banner').getByTestId('theme-toggle');
    expect(await theme(page)).toBe('dark');
    await expect(toggle).toHaveAttribute('aria-label', 'Tema: sistema. Alternar para claro');

    await toggle.click();
    await expect.poll(() => theme(page)).toBe('light');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(rgb(243, 246, 251));
    await toggle.click();
    await expect.poll(() => theme(page)).toBe('dark');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-label', 'Tema: sistema. Alternar para claro');

    await toggle.click();
    await page.reload();
    expect(await theme(page)).toBe('light');
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBe('light');
  });

  test('Minha conta tem a seção Aparência com as três opções', async ({ page }) => {
    await register(page, uniqueEmail());
    await page.goto('/settings');
    const group = page.getByRole('radiogroup', { name: 'Aparência' });
    await expect(group.getByRole('radio')).toHaveCount(3);
    await group.getByRole('radio', { name: 'Claro' }).check();
    await expect.poll(() => theme(page)).toBe('light');
  });

  test('a barra do topo e o menu lateral são de vidro, e viram opacos com contraste alto', async ({ page }) => {
    await register(page, uniqueEmail());
    const bg = (testid: string) => page.getByTestId(testid).evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, blur: getComputedStyle(el).backdropFilter }));
    const side = await bg('sidenav');
    expect(side.bg).toMatch(/^rgba\(19, 27, 46, 0\.\d+\)$/);
    expect(side.blur).toContain('blur');

    await page.emulateMedia({ contrast: 'more' });
    const opaque = await bg('sidenav');
    expect(opaque.bg).toBe(rgb(19, 27, 46));
    expect(opaque.blur).toBe('none');
  });

  test('Minha conta desliga o desfoque (vidro): a barra do topo e o menu lateral ficam sem filtro, e a escolha persiste', async ({ page }) => {
    await register(page, uniqueEmail());
    expect(await glass(page)).toBe('blur');
    await page.goto('/settings');
    const toggle = page.getByRole('region', { name: 'Aparência' }).getByRole('switch', { name: 'Desfoque (vidro)' });
    await expect(toggle).toBeChecked();
    const blur = (testid: string) => page.getByTestId(testid).evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(await blur('sidenav')).toContain('blur(12px)');

    await toggle.uncheck();
    await expect.poll(() => glass(page)).toBe('flat');
    expect(await page.evaluate((key) => localStorage.getItem(key), GLASS_KEY)).toBe('flat');
    expect(await blur('sidenav')).toBe('none');

    await page.reload();
    expect(await glass(page)).toBe('flat');
    await expect(page.getByRole('switch', { name: 'Desfoque (vidro)' })).not.toBeChecked();
    expect(await blur('sidenav')).toBe('none');

    await page.getByRole('switch', { name: 'Desfoque (vidro)' }).check();
    await expect.poll(() => glass(page)).toBe('blur');
    expect(await blur('sidenav')).toContain('blur');
  });

  test('um valor inválido gravado para o desfoque é ignorado e o sem flash respeita "sólido"', async ({ page }) => {
    await page.addInitScript((key) => localStorage.setItem(key, '"><script>'), GLASS_KEY);
    await page.goto('/login');
    expect(await glass(page)).toBe('blur');

    const other = await page.context().newPage();
    await other.addInitScript((key) => {
      localStorage.setItem(key, 'flat');
      const seen: string[] = [];
      (window as unknown as { __glass: string[] }).__glass = seen;
      new MutationObserver((records) => {
        for (const record of records) seen.push((record.target as HTMLElement).getAttribute('data-glass') ?? '');
      }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-glass'] });
    }, GLASS_KEY);
    await other.goto('/login');
    const seen = await other.evaluate(() => (window as unknown as { __glass: string[] }).__glass);
    expect(seen).not.toContain('blur');
    expect(seen[0]).toBe('flat');
  });

  test('Minha conta passa no axe com o desfoque desligado nos dois temas', async ({ page }) => {
    await register(page, uniqueEmail());
    await page.goto('/settings');
    await page.getByRole('switch', { name: 'Desfoque (vidro)' }).uncheck();
    const problems: string[] = [];
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect.poll(() => theme(page)).toBe(scheme);
      for (const v of await violations(page)) problems.push(`${scheme}: ${v}`);
    }
    expect(problems).toEqual([]);
  });

  test('no tema claro o foco dos campos é neutro e os cartões têm borda legível', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.goto('/transactions');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const form = page.locator('gef-group-form');
    await form.getByLabel('Descrição ou loja').focus();
    const [outline, style] = await form.getByLabel('Descrição ou loja').evaluate((el) => [getComputedStyle(el).outlineColor, getComputedStyle(el).outlineStyle]);
    expect(style).toBe('solid');
    expect(outline).toBe(rgb(71, 85, 105));
  });

  test('telas de acesso e autenticadas passam no axe (WCAG AA) no tema claro', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    const problems: string[] = [];
    for (const path of ['/login', '/register', '/forgot-password']) {
      await page.goto(path);
      await expect(page.getByRole('button').first()).toBeVisible();
      expect(await theme(page)).toBe('light');
      for (const v of await violations(page)) problems.push(`${path}: ${v}`);
    }
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await createAccount(page, 'Nubank', 'CREDIT_CARD', { closing: 10, due: 17 });
    for (const [path, heading] of [
      ['/', 'Painel do mês'],
      ['/transactions', 'Lançamentos'],
      ['/invoices', 'Faturas'],
      ['/cashflow', 'Fluxo de caixa'],
      ['/accounts', 'Contas e cartões'],
      ['/categories', 'Categorias'],
      ['/settings', 'Minha conta'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
      await expect(page.getByText(/Carregando/)).toHaveCount(0);
      for (const v of await violations(page)) problems.push(`${path}: ${v}`);
    }
    expect(problems).toEqual([]);
  });

  /** Conta de origem, uma conta fora do Saldo Geral, um orçamento estourado e uma meta com prazo e saldo inicial (valor sem conta). */
  async function seedBudgetAndGoal(page: Page, request: APIRequestContext) {
    const email = uniqueEmail();
    await register(page, email);
    const headers = { Authorization: `Bearer ${await apiLogin(request, email)}` };
    const post = async (path: string, data: unknown) => {
      const response = await request.post(`${API}${path}`, { headers, data });
      expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
      return response.json();
    };
    const checking = { type: 'CHECKING', holderType: 'PF', openingBalance: '100.00' };
    const account = await post('/accounts', { ...checking, name: 'Itaú' });
    await post('/accounts', { ...checking, name: 'Caixinha de reserva para emergências', includeInBalance: false });
    const categories = (await (await request.get(`${API}/categories`, { headers })).json()) as { id: number; name: string }[];
    const categoryId = (name: string) => categories.find((c) => c.name === name)?.id;
    const entry = { recurrenceType: 'VARIABLE', accountId: account.id, purchaseDate: todayIso(), firstDueDate: todayIso() };
    await post('/transaction-groups', { ...entry, description: 'Mercado', totalAmount: '1000.00', categoryId: categoryId('Alimentação') });
    const budget = await request.put(`${API}/budgets/${categoryId('Alimentação')}`, { headers, data: { limitAmount: '100.00' } });
    expect(budget.ok(), `orçamento: ${budget.status()}`).toBe(true);
    await post('/goals', {
      name: 'Reserva de emergência para imprevistos da família',
      targetAmount: '1234567.89',
      initialAmount: '250000.00',
      targetDate: `${Number(todayIso().slice(0, 4)) + 1}-12-31`,
    });
  }

  test('metas passam no axe nos dois temas, na tela e nos painéis', async ({ page, request }) => {
    await seedBudgetAndGoal(page, request);
    const problems: string[] = [];
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/goals');
      await expect(page.locator('[data-goal-id]')).toBeVisible();
      await expect(page.getByText(/Carregando/)).toHaveCount(0);
      expect(await theme(page)).toBe(scheme);
      for (const v of await violations(page)) problems.push(`${scheme} /goals: ${v}`);

      await page.locator('[data-testid^="contribute-goal-"]').click();
      await expect(page.getByTestId('contribution-account-hint')).toBeVisible();
      for (const v of await violations(page)) problems.push(`${scheme} aportar: ${v}`);
      await page.getByTestId('mode-withdraw').click();
      await expect(page.getByRole('radio', { name: 'Resgatar' })).toBeChecked();
      // O saldo inicial da meta nunca saiu de uma conta: o resgate avisa e oferece excluir o registro.
      await expect(page.getByTestId('external-notice')).toBeVisible();
      for (const v of await violations(page)) problems.push(`${scheme} resgatar: ${v}`);
      await page.keyboard.press('Escape');

      await page.locator('[data-testid^="history-goal-"]').click();
      await expect(page.getByTestId('goal-history-list')).toBeVisible();
      for (const v of await violations(page)) problems.push(`${scheme} histórico: ${v}`);
      await page.locator('[data-testid^="delete-contribution-"]').first().click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      for (const v of await violations(page)) problems.push(`${scheme} excluir movimentação: ${v}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('alertdialog')).toBeHidden();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('goal-history-list')).toBeHidden();

      // Meta com dinheiro guardado: a exclusão é bloqueada com a explicação.
      await page.getByRole('button', { name: /^Ações da meta/ }).click();
      await page.getByRole('menuitem', { name: 'Excluir' }).click();
      await expect(page.getByTestId('confirm-blocked')).toBeVisible();
      for (const v of await violations(page)) problems.push(`${scheme} excluir meta bloqueada: ${v}`);
      await page.keyboard.press('Escape');

      await page.getByTestId('new-goal-btn').click();
      await page.getByRole('button', { name: 'Criar meta' }).click();
      await expect(page.getByTestId('error-name')).toBeVisible();
      for (const v of await violations(page)) problems.push(`${scheme} nova meta: ${v}`);
      await page.keyboard.press('Escape');
    }
    expect(problems).toEqual([]);
  });

  test('orçamentos e metas cabem em 360px, sem rolagem horizontal e com alvos de 44px', async ({ page, request }) => {
    await seedBudgetAndGoal(page, request);
    await page.setViewportSize({ width: 360, height: 740 });
    const problems: string[] = [];
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const small = async (selector: string) => {
      // Os painéis abrem com animação: medir antes dela terminar daria alturas intermediárias.
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      return page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height < 43.5).length);
    };

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [path, marker] of [
        ['/budgets', page.locator('li[data-budget-category]')],
        ['/goals', page.locator('[data-goal-id]')],
      ] as const) {
        await page.goto(path);
        await expect(marker).toBeVisible();
        await expect(page.getByText(/Carregando/)).toHaveCount(0);
        expect(await overflow(), `${scheme} ${path}: rolagem horizontal`).toBeLessThanOrEqual(0);
        expect(await small('main section button'), `${scheme} ${path}: alvos menores que 44px`).toBe(0);
        for (const v of await violations(page)) problems.push(`${scheme} ${path}: ${v}`);
      }
      // Painéis de formulário também cabem na largura.
      await page.locator('[data-testid^="contribute-goal-"]').click();
      expect(await page.locator('.gef-sheet').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await page.getByTestId('mode-withdraw').click();
      await expect(page.getByTestId('external-notice')).toBeVisible();
      expect(await page.locator('.gef-sheet').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await small('.gef-sheet button'), `${scheme} resgatar: alvos menores que 44px`).toBe(0);
      // O botão do aviso quebra linha: nunca passa da borda do aviso.
      const notice = await boxOf(page, 'external-notice');
      const shortcut = await boxOf(page, 'external-open-history');
      expect(shortcut.x, `${scheme} resgatar: atalho à esquerda do aviso`).toBeGreaterThanOrEqual(notice.x);
      expect(shortcut.x + shortcut.width, `${scheme} resgatar: atalho vaza à direita do aviso`).toBeLessThanOrEqual(notice.x + notice.width + 0.5);
      await page.keyboard.press('Escape');
      await page.locator('[data-testid^="history-goal-"]').click();
      await expect(page.getByTestId('goal-history-list')).toBeVisible();
      expect(await page.locator('.gef-sheet').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await small('.gef-sheet button'), `${scheme} histórico: alvos menores que 44px`).toBe(0);
      await page.keyboard.press('Escape');
      await page.goto('/budgets');
      await page.getByTestId('new-budget-btn').click();
      expect(await page.locator('.gef-sheet').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      for (const v of await violations(page)) problems.push(`${scheme} definir orçamento: ${v}`);
      await page.keyboard.press('Escape');
    }
    expect(problems).toEqual([]);
  });

  /** Conta com saldo, uma meta, um aporte e um resgate de hoje: o fluxo de caixa do mês mostra os dois movimentos. */
  async function seedGoalMovements(page: Page, request: APIRequestContext) {
    const email = uniqueEmail();
    await register(page, email);
    const headers = { Authorization: `Bearer ${await apiLogin(request, email)}` };
    const post = async (path: string, data: unknown) => {
      const response = await request.post(`${API}${path}`, { headers, data });
      expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
      return response.json();
    };
    const account = await post('/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF', openingBalance: '5000.00' });
    const goal = await post('/goals', { name: 'Viagem', targetAmount: '3000.00' });
    await post(`/goals/${goal.id}/contributions`, { amount: '400.00', accountId: account.id });
    await post(`/goals/${goal.id}/contributions`, { amount: '-150.00', accountId: account.id });
  }

  test('o fluxo de caixa com metas passa no axe nos dois temas, também em 360, 768 e 1024px, sem rolagem horizontal', async ({ page, request }) => {
    await seedGoalMovements(page, request);
    const problems: string[] = [];
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    // 768 e 1024px já usam a tabela (o modo de cartões vai até 767px) e ela tem oito colunas.
    for (const width of [1280, 1024, 768, 360]) {
      await page.setViewportSize({ width, height: 800 });
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto('/cashflow');
        await expect(page.getByText(/Calculando/)).toHaveCount(0);
        await expect(page.getByText('Guardado em metas').first()).toBeVisible();
        await expect(page.getByText('Resgatado de metas').first()).toBeVisible();
        expect(await overflow(), `${scheme} ${width}px: rolagem horizontal`).toBeLessThanOrEqual(0);
        await expectGoalMovements(page, `${scheme} ${width}px`, width);
        for (const v of await violations(page)) problems.push(`${scheme} ${width}px /cashflow: ${v}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test('a tabela de orçamentos com valores na casa dos milhares não rola em 768 e 1024px', async ({ page, request }) => {
    const email = uniqueEmail();
    await register(page, email);
    const headers = { Authorization: `Bearer ${await apiLogin(request, email)}` };
    const post = async (path: string, data: unknown) => {
      const response = await request.post(`${API}${path}`, { headers, data });
      expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
      return response.json();
    };
    const account = await post('/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF', openingBalance: '100.00' });
    const categories = (await (await request.get(`${API}/categories`, { headers })).json()) as { id: number; name: string }[];
    const entry = { recurrenceType: 'VARIABLE', accountId: account.id, purchaseDate: todayIso(), firstDueDate: todayIso() };
    // Os textos mais largos de cada coluna: estouro, ajuste do mês e a categoria de nome mais comprido.
    for (const [name, spent, referenceMonth] of [
      ['Alimentação', '9999.99', todayIso().slice(0, 7)],
      ['Outras despesas', '8500.00', null],
    ] as const) {
      const categoryId = categories.find((c) => c.name === name)?.id;
      await post('/transaction-groups', { ...entry, description: name, totalAmount: spent, categoryId });
      const budget = await request.put(`${API}/budgets/${categoryId}`, { headers, data: { limitAmount: '8500.00', referenceMonth } });
      expect(budget.ok(), `orçamento: ${budget.status()}`).toBe(true);
    }

    for (const width of [768, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/budgets');
      await expect(page.locator('tr[data-budget-category]')).toHaveCount(2);
      const overflow = await page.getByTestId('budgets-list').evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow, `${width}px: rolagem na tabela`).toBeLessThanOrEqual(0);
    }
  });

  test('saldo projetado negativo e orçamento estourado passam no axe nos dois temas, também com contraste alto', async ({ page, request }) => {
    test.slow();
    const email = uniqueEmail();
    await register(page, email);
    const headers = { Authorization: `Bearer ${await apiLogin(request, email)}` };
    const post = async (path: string, data: unknown) => {
      const response = await request.post(`${API}${path}`, { headers, data });
      expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
      return response.json();
    };
    const account = await post('/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF', openingBalance: '100.00' });
    const categories = (await (await request.get(`${API}/categories`, { headers })).json()) as { id: number; name: string }[];
    const categoryId = (name: string) => categories.find((c) => c.name === name)?.id;
    const entry = { recurrenceType: 'VARIABLE', accountId: account.id, purchaseDate: todayIso(), firstDueDate: todayIso() };
    await post('/transaction-groups', { ...entry, description: 'Salário', totalAmount: '500.00', categoryId: categoryId('Salário') });
    await post('/transaction-groups', { ...entry, description: 'Mercado', totalAmount: '1000.00', categoryId: categoryId('Alimentação') });
    const budget = await request.put(`${API}/budgets/${categoryId('Alimentação')}`, { headers, data: { limitAmount: '100.00' } });
    expect(budget.ok(), `orçamento: ${budget.status()}`).toBe(true);

    const problems: string[] = [];
    // Com contraste alto o vidro vira superfície opaca: é o fundo mais exigente para o texto de perigo.
    for (const scheme of ['light', 'dark'] as const) {
      for (const contrast of ['no-preference', 'more'] as const) {
        const mode = `${scheme} contraste=${contrast}`;
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.emulateMedia({ colorScheme: scheme, contrast });
        for (const [path, marker] of [
          ['/cashflow', page.getByTestId('cashflow-lowest-monthly')],
          ['/budgets', page.locator('[data-status="EXCEEDED"]').first()],
          ['/', page.locator('[data-status="EXCEEDED"]').first()],
        ] as const) {
          await page.goto(path);
          await expect(marker).toBeVisible();
          if (path === '/cashflow') {
            await expect(marker).toContainText('saldo negativo');
          }
          await expect(page.getByText(/Carregando/)).toHaveCount(0);
          expect(await theme(page)).toBe(scheme);
          for (const v of await violations(page)) problems.push(`${mode} ${path}: ${v}`);
        }

        await page.goto('/transactions');
        await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
        const form = page.locator('gef-group-form');
        await chooseOption(page, form, 'Categoria', 'Alimentação');
        await expect(form.getByTestId('budget-hint')).toHaveAttribute('data-status', 'EXCEEDED');
        for (const v of await violations(page)) problems.push(`${mode} lançamento: ${v}`);
        for (const v of await contrastProblems(page, '[data-testid="budget-hint"]')) problems.push(`${mode} aviso de orçamento: ${v}`);

        await page.setViewportSize({ width: 360, height: 800 });
        await page.goto('/cashflow');
        const card = page.getByTestId('cashflow-card').filter({ hasText: 'Negativo' }).first();
        await expect(card.getByText('Negativo', { exact: true })).toBeVisible();
        for (const v of await violations(page)) problems.push(`${mode} 360px /cashflow: ${v}`);
        const pill = '[data-testid="cashflow-card"] span.rounded-full.text-gefinc-danger';
        for (const v of await contrastProblems(page, pill)) problems.push(`${mode} pílula Negativo: ${v}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test('o seletor Valor total / Valor da parcela do cadastro completo está separado do campo de valor', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.goto('/transactions');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const form = page.locator('gef-group-form');
    await chooseOption(page, form, 'Tipo', 'Parcelado');
    const mode = form.locator('gef-amount-mode-switch');
    await expect(mode).toContainText('O valor digitado é');
    await expect(mode.getByRole('button')).toHaveText(['Valor total', 'Valor da parcela']);
    await mode.getByRole('button', { name: 'Valor da parcela' }).click();
    await expect(mode.getByRole('button', { name: 'Valor da parcela' })).toHaveAttribute('aria-pressed', 'true');
    expect(await form.locator('gef-money-input gef-amount-mode-switch').count()).toBe(0);
  });

  test('/login cabe sem rolagem vertical em 360x640 e o botão de tema fica fora do cartão sem sobreposição', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();

    const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(scrollHeight).toBeLessThanOrEqual(640);

    const toggle = await page.getByTestId('theme-toggle').boundingBox();
    const card = await page.locator('gef-auth-card section').boundingBox();
    if (!toggle || !card) throw new Error('Bounding box ausente');
    expect(toggle.y + toggle.height).toBeLessThanOrEqual(card.y);
  });
});
