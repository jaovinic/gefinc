import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { BrowserContext, Page, expect, test } from '@playwright/test';
import {
  APP_API,
  TestUser,
  apiGet,
  apiPost,
  categoryId,
  chooseAccount,
  chooseOption,
  fillDate,
  newUser,
  openMore,
  openTab,
  signIn,
  todayIso,
} from '../src/support';
import { StaticServer } from './static-server';

const ROOT = resolve(__dirname, '../../..');
const DIST = join(ROOT, 'dist/apps/mobile-app-pwa/browser');

const server = new StaticServer(DIST);
const tempDirs: string[] = [];

test.beforeEach(async () => {
  server.dir = DIST;
  await server.start();
});

test.afterEach(async () => {
  await server.stop();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const banner = (page: Page) => page.getByTestId('offline-banner');
const card = (page: Page, description: string) => page.getByTestId('transaction-card').filter({ hasText: description });
const totalMonth = (page: Page) => page.locator('[data-indicator="total-month"]');
const dashboard = (page: Page) => page.getByRole('heading', { name: 'Painel do mês' });

async function seed(request: Parameters<typeof newUser>[0], description = 'Mercado', amount = '150.00') {
  const user = await newUser(request);
  const account = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
  const food = await categoryId(request, user, 'Alimentação');
  await apiPost(request, user, '/transaction-groups', {
    description, recurrenceType: 'VARIABLE', totalAmount: amount, accountId: account.id, categoryId: food,
    purchaseDate: todayIso(), firstDueDate: todayIso(),
  });
  return user;
}

async function countOf(request: Parameters<typeof newUser>[0], user: TestUser, description: string): Promise<number> {
  const page = (await apiGet(request, user, `/transactions?month=${todayIso().slice(0, 7)}&size=100`)) as { content: { description: string }[] };
  return page.content.filter((t) => t.description === description).length;
}

/** Espera o worker assumir a página e guardar todos os arquivos da lista (`ngsw.json`). */
async function waitForPrecache(page: Page) {
  const manifest = JSON.parse(readFileSync(join(server.dir, 'ngsw.json'), 'utf8')) as { assetGroups: { urls: string[] }[] };
  const urls = manifest.assetGroups.flatMap((group) => group.urls);
  expect(urls.length).toBeGreaterThan(10);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 60_000 });
  await expect
    .poll(
      () => page.evaluate(async (list) => (await Promise.all(list.map((url) => caches.match(url)))).filter((r) => !r).length, urls),
      { timeout: 60_000 },
    )
    .toBe(0);
}

/** Entra, abre Lançamentos (aquece a cópia local), volta ao Painel e espera o worker ficar pronto. */
async function enter(page: Page, email: string, description = 'Mercado') {
  await signIn(page, email);
  await openTab(page, 'Lançamentos');
  await expect(card(page, description)).toBeVisible();
  await openTab(page, 'Painel');
  await expect(totalMonth(page)).toBeVisible();
  await waitForPrecache(page);
}

async function goOffline(context: BrowserContext) {
  await server.stop();
  await context.setOffline(true);
}

async function goOnline(context: BrowserContext) {
  await server.start();
  await context.setOffline(false);
}

async function newExpense(page: Page, description: string, cents: string) {
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
  const form = page.getByRole('dialog', { name: 'Novo lançamento' }).locator('gef-group-form');
  await form.getByLabel('Descrição ou loja').fill(description);
  await chooseAccount(page, form, 'Itaú');
  await chooseOption(page, form, 'Categoria', 'Alimentação');
  await form.getByLabel('Valor').fill(cents);
  await fillDate(form.getByLabel(/vencimento/i), todayIso());
  await form.getByRole('button', { name: 'Salvar' }).click();
}

/** Grava como pendente um lançamento, com a API fora do alcance só para a escrita e as leituras. */
async function queueExpense(page: Page, context: BrowserContext, description: string) {
  await openTab(page, 'Lançamentos');
  await context.setOffline(true);
  await newExpense(page, description, '4000');
  await expect(banner(page)).toContainText('1 operação pendente de envio');
}

/** Cópia do build num diretório temporário (em `dist/`), para publicar outra "versão". */
function copyDist(): string {
  const dir = mkdtempSync(join(ROOT, 'dist', 'pwa-e2e-'));
  tempDirs.push(dir);
  cpSync(DIST, dir, { recursive: true });
  return dir;
}

const hasSessionKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => /gefinc\.(access|refresh)-token/.test(k)).length);

test.describe('PWA sem internet', () => {
  test('recarregar sem rede abre o painel com os últimos dados e a data deles', async ({ page, request, context }) => {
    const user = await seed(request);
    await enter(page, user.email);
    await expect(totalMonth(page)).toContainText('150,00');

    await goOffline(context);
    await page.reload();

    await expect(dashboard(page)).toBeVisible();
    await expect(totalMonth(page)).toContainText('150,00');
    await expect(banner(page)).toContainText('Sem conexão');
    await expect(banner(page)).toContainText('Dados de');
  });

  test('uma aba nova abre sem rede', async ({ page, request, context }) => {
    const user = await seed(request);
    await enter(page, user.email);

    await goOffline(context);
    const tab = await context.newPage();
    await page.close();
    await tab.goto('/');

    await expect(dashboard(tab)).toBeVisible();
    await expect(totalMonth(tab)).toContainText('150,00');
  });

  test('telas carregadas sob demanda, nunca visitadas, abrem sem rede', async ({ page, request, context }) => {
    const user = await seed(request);
    await signIn(page, user.email);
    await waitForPrecache(page);

    await goOffline(context);
    await page.reload();
    await expect(dashboard(page)).toBeVisible();

    await openTab(page, 'Faturas');
    await expect(page.getByRole('heading', { name: 'Faturas' })).toBeVisible();
    await page.goto('/novo');
    await expect(page.getByLabel('Valor', { exact: true })).toBeVisible();
  });

  test('lançamento feito sem rede continua na fila após recarregar e é enviado uma única vez', async ({ page, request, context }) => {
    const user = await seed(request);
    await enter(page, user.email);
    await openTab(page, 'Lançamentos');
    await goOffline(context);
    await newExpense(page, 'Padaria', '1200');
    await expect(banner(page)).toContainText('1 operação pendente de envio');

    await page.reload();
    await expect(banner(page)).toContainText('1 operação pendente de envio');
    await expect(card(page, 'Padaria')).toContainText('Pendente de envio');

    await goOnline(context);
    await expect(banner(page)).toHaveCount(0, { timeout: 30_000 });
    expect(await countOf(request, user, 'Padaria')).toBe(1);
  });

  test('nenhuma resposta da API nem de outra origem vai para o Cache Storage', async ({ page, request }) => {
    const user = await seed(request);
    await enter(page, user.email);
    // com o worker já no controle, passa de novo pelas telas para as chamadas atravessarem por ele
    await page.reload();
    await expect(dashboard(page)).toBeVisible();
    await openTab(page, 'Lançamentos');
    await expect(card(page, 'Mercado')).toBeVisible();

    const urls = await page.evaluate(async () => {
      const found: string[] = [];
      for (const name of await caches.keys()) {
        for (const entry of await (await caches.open(name)).keys()) {
          found.push(entry.url);
        }
      }
      return found;
    });

    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    expect(urls.length).toBeGreaterThan(10);
    // as entradas do próprio worker (controle de versão) usam caminhos relativos a esta origem
    expect(urls.filter((url) => new URL(url).origin !== 'http://localhost:8100')).toEqual([]);
    expect(urls.filter((url) => new URL(url).pathname.startsWith('/api/'))).toEqual([]);
  });

  test('conectado mas sem alcançar a API, o app usa a cópia local e a fila', async ({ page, request, context }) => {
    const user = await seed(request);
    await enter(page, user.email);
    await page.reload();
    await expect(dashboard(page)).toBeVisible();

    // uma conexão recusada tem de chegar ao app como erro de rede (status 0), nunca como o 504 inventado pelo
    // worker do Angular; a porta 8199 não tem ninguém escutando
    expect(await page.evaluate(() => fetch('http://localhost:8199/').then((r) => r.status, () => 0))).toBe(0);

    // o navegador continua se dizendo conectado, mas a conexão com a API é recusada
    await context.route(`${APP_API}/**`, (route) => route.abort('connectionrefused'));
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);

    await openTab(page, 'Lançamentos');
    await expect(card(page, 'Mercado')).toBeVisible();
    await newExpense(page, 'Cinema', '4000');
    await expect(banner(page)).toContainText('1 operação pendente de envio');
    expect(await countOf(request, user, 'Cinema')).toBe(0);

    await context.unroute(`${APP_API}/**`);
    await page.getByRole('button', { name: 'Sincronizar agora' }).click();
    await expect(banner(page)).toHaveCount(0, { timeout: 30_000 });
    expect(await countOf(request, user, 'Cinema')).toBe(1);
  });

  test('uma publicação nova avisa, atualiza pelo botão e mantém a fila', async ({ page, request, context }) => {
    const user = await seed(request);
    await enter(page, user.email);
    await queueExpense(page, context, 'Livraria');

    const next = copyDist();
    const index = join(next, 'index.html');
    writeFileSync(index, readFileSync(index, 'utf8').replace('<head>', '<head><meta name="gefinc-versao" content="b">'));
    // o `ngsw.json` é refeito como num build: hashes novos para os arquivos que mudaram
    execFileSync(
      process.execPath,
      ['node_modules/@angular/service-worker/ngsw-config.js', relative(ROOT, next), 'apps/mobile-app/ngsw-config.json'],
      { cwd: ROOT },
    );
    server.dir = next;
    await expect(page.locator('meta[name="gefinc-versao"]')).toHaveCount(0);

    // a escrita continua sem chegar à API enquanto a versão é trocada
    await context.route(`${APP_API}/**`, (route) => route.abort('connectionrefused'));
    await context.setOffline(false);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

    const update = page.getByTestId('update-banner');
    await expect(update).toContainText('Nova versão disponível.', { timeout: 60_000 });
    await update.getByRole('button', { name: 'Atualizar' }).click();

    await expect(page.locator('meta[name="gefinc-versao"]')).toHaveCount(1, { timeout: 30_000 });
    await expect(banner(page)).toContainText('1 operação pendente de envio');

    await context.unroute(`${APP_API}/**`);
    await page.getByRole('button', { name: 'Sincronizar agora' }).click();
    await expect(banner(page)).toHaveCount(0, { timeout: 30_000 });
    expect(await countOf(request, user, 'Livraria')).toBe(1);
  });

  test('o worker de desativação remove o registro e os caches sem mexer na fila', async ({ page, request, context }) => {
    const user = await seed(request);
    await enter(page, user.email);
    await queueExpense(page, context, 'Farmácia');
    const storedBefore = await page.evaluate(() => Object.keys(localStorage).sort());

    const killed = copyDist();
    copyFileSync(join(ROOT, 'tools/pwa/kill-sw.js'), join(killed, 'gefinc-sw.js'));
    server.dir = killed;
    await context.route(`${APP_API}/**`, (route) => route.abort('connectionrefused'));
    await context.setOffline(false);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());

    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), { timeout: 30_000 }).toBe(0);
    expect(await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('ngsw:')))).toEqual([]);
    expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(storedBefore);
    await expect(banner(page)).toContainText('1 operação pendente de envio');
  });

  test('sair apaga a sessão e a cópia: recarregar sem rede vai ao login sem dados', async ({ page, request, context }) => {
    const user = await seed(request);
    await enter(page, user.email);
    await (await openMore(page)).getByRole('button', { name: 'Sair' }).click();
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
    await expect.poll(() => hasSessionKeys(page)).toBe(0);

    await goOffline(context);
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
    await expect(page.getByText('Mercado')).toHaveCount(0);
    await expect(totalMonth(page)).toHaveCount(0);
  });

  test('quem entra depois no mesmo navegador não vê, sem rede, os dados de quem saiu', async ({ page, request, context }) => {
    const first = await seed(request);
    const second = await seed(request, 'Aluguel', '900.00');
    await enter(page, first.email);
    await (await openMore(page)).getByRole('button', { name: 'Sair' }).click();
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
    await enter(page, second.email, 'Aluguel');

    await goOffline(context);
    await page.reload();

    await expect(totalMonth(page)).toContainText('900,00');
    await openTab(page, 'Lançamentos');
    await expect(card(page, 'Aluguel')).toBeVisible();
    await expect(card(page, 'Mercado')).toHaveCount(0);
  });
});
