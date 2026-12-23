import { Page, expect, test } from '@playwright/test';
import { apiGet, apiPost, categoryId, newUser, openTab, signIn, todayIso, chooseAccount, chooseOption, fillDate } from './support';

const card = (page: Page, description: string) => page.getByTestId('transaction-card').filter({ hasText: description });

async function chooseAction(page: Page, description: string, action: string) {
  await page.getByRole('button', { name: `Ações para ${description}` }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

async function openNewTransaction(page: Page) {
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
  return page.getByRole('dialog', { name: 'Novo lançamento' }).locator('gef-group-form');
}

async function seed(request: Parameters<typeof newUser>[0]) {
  const user = await newUser(request);
  const checking = await apiPost(request, user, '/accounts', { name: 'Itaú', type: 'CHECKING', holderType: 'PF' });
  const nubank = await apiPost(request, user, '/accounts', { name: 'Nubank', type: 'CREDIT_CARD', closingDay: 10, dueDay: 17, bankAccountId: checking.id });
  return { user, checking, nubank };
}

test.describe('lançamentos completos no celular', () => {
  test('avulso: cadastra, paga, desfaz e exclui com confirmação', async ({ page, request }) => {
    const { user } = await seed(request);
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();

    const form = await openNewTransaction(page);
    await form.getByLabel('Descrição ou loja').fill('Mercado');
    await chooseAccount(page, form, 'Itaú');
    await chooseOption(page, form, 'Categoria', 'Alimentação');
    await form.getByLabel('Valor').fill('15000');
    await fillDate(form.getByLabel('Data da compra'), todayIso());
    await fillDate(form.getByLabel(/vencimento/i), todayIso());
    // avulso de hoje oferece "dar baixa hoje" (ligado por padrão): este teste cobre o fluxo pendente
    await form.getByLabel('Já paguei, dar baixa hoje').uncheck();
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(card(page, 'Mercado')).toContainText('R$ 150,00');
    await expect(card(page, 'Mercado')).toContainText('Pend');

    await chooseAction(page, 'Mercado', 'Pagar');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(card(page, 'Mercado')).toContainText('Pago');

    await chooseAction(page, 'Mercado', 'Desfazer');
    await expect(card(page, 'Mercado')).toContainText('Pend');

    await chooseAction(page, 'Mercado', 'Excluir');
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('1 lançamento(s)');
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(card(page, 'Mercado')).toBeVisible();

    await chooseAction(page, 'Mercado', 'Excluir');
    await dialog.getByRole('button', { name: 'Excluir "Mercado"' }).click();
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();
  });

  test('edita descrição de pendente e pago e pesquisa por descrição', async ({ page, request }) => {
    const { user, checking } = await seed(request);
    const food = await categoryId(request, user, 'Alimentação');
    const leisure = await categoryId(request, user, 'Lazer');
    for (const [description, category] of [['Mercado Bairro', food], ['Cinema Shopping', leisure]] as const) {
      await apiPost(request, user, '/transaction-groups', {
        description, recurrenceType: 'VARIABLE', totalAmount: '50.00', accountId: checking.id,
        categoryId: category, purchaseDate: todayIso(), firstDueDate: todayIso(),
      });
    }
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');
    await expect(card(page, 'Mercado Bairro')).toBeVisible();

    await chooseAction(page, 'Mercado Bairro', 'Editar');
    const editDialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    await editDialog.getByLabel('Descrição').fill('Supermercado Central');
    await editDialog.getByRole('button', { name: 'Salvar' }).click();
    await expect(card(page, 'Supermercado Central')).toBeVisible();

    await chooseAction(page, 'Supermercado Central', 'Pagar');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(card(page, 'Supermercado Central')).toContainText('Pago');

    await chooseAction(page, 'Supermercado Central', 'Editar');
    await expect(editDialog.getByLabel('Valor')).toHaveCount(0);
    await editDialog.getByLabel('Descrição').fill('Feira Orgânica');
    await editDialog.getByRole('button', { name: 'Salvar' }).click();
    await expect(card(page, 'Feira Orgânica')).toContainText('Pago');

    const search = page.getByLabel('Pesquisar por descrição');
    await search.fill('cinema');
    await expect(card(page, 'Cinema Shopping')).toBeVisible();
    await expect(card(page, 'Feira Orgânica')).toHaveCount(0);

    await page.getByRole('button', { name: 'Limpar busca' }).click();
    await expect(card(page, 'Feira Orgânica')).toBeVisible();
    await expect(card(page, 'Cinema Shopping')).toBeVisible();
  });

  test('fixo repete nos meses seguintes, muda de valor a partir de um mês e pode ser encerrado', async ({ page, request }) => {
    const { user } = await seed(request);
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');

    const form = await openNewTransaction(page);
    await chooseOption(page, form, 'Tipo', 'Fixo');
    await form.getByLabel('Descrição ou loja').fill('Internet');
    await chooseAccount(page, form, 'Itaú');
    await chooseOption(page, form, 'Categoria', 'Serviços');
    await form.getByLabel('Valor').fill('9990');
    await fillDate(form.getByLabel('Data da compra'), todayIso());
    await fillDate(form.getByLabel(/vencimento/i), todayIso());
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(card(page, 'Internet')).toContainText('Fixo');

    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(card(page, 'Internet')).toContainText('R$ 99,90');

    // muda o valor a partir do mês seguinte
    await chooseAction(page, 'Internet', 'Alterar valor daqui');
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    await dialog.getByLabel('Novo valor').fill('12000');
    await dialog.getByRole('button', { name: 'Aplicar' }).click();
    await expect(card(page, 'Internet')).toContainText('R$ 120,00');
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    await expect(card(page, 'Internet')).toContainText('R$ 99,90');

    // encerra no mês corrente: o seguinte fica sem a ocorrência
    await chooseAction(page, 'Internet', 'Encerrar aqui');
    await expect(page.getByRole('alertdialog')).toContainText('As ocorrências pendentes depois deste mês serão removidas');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Encerrar lançamento' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();
  });

  test('fixo: troca a categoria só nesta ocorrência ou nesta e nas próximas', async ({ page, request }) => {
    // muitas idas ao painel de edição: passa do tempo padrão com as demais suítes rodando em paralelo
    test.slow();
    const { user } = await seed(request);
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');

    const form = await openNewTransaction(page);
    await chooseOption(page, form, 'Tipo', 'Fixo');
    await form.getByLabel('Descrição ou loja').fill('Internet');
    await chooseAccount(page, form, 'Itaú');
    await chooseOption(page, form, 'Categoria', 'Serviços');
    await form.getByLabel('Valor').fill('9990');
    await fillDate(form.getByLabel('Data da compra'), todayIso());
    await fillDate(form.getByLabel(/vencimento/i), todayIso());
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(card(page, 'Internet')).toContainText('Fixo');

    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    const category = dialog.getByTestId('edit-category');
    const nextMonth = page.getByRole('button', { name: 'Próximo mês' });
    const previousMonth = page.getByRole('button', { name: 'Mês anterior' });

    async function changeCategory(name: string, scope: 'Só esta ocorrência' | 'Esta e as próximas') {
      await chooseAction(page, 'Internet', 'Editar');
      await chooseOption(page, dialog, 'Categoria', name);
      await expect(dialog.getByRole('radio', { name: 'Só esta ocorrência' })).toBeChecked();
      await dialog.getByRole('radio', { name: scope }).check();
      // A lista fica na tela durante a recarga: sem esperar a resposta, o painel seguinte abriria com a categoria antiga.
      const reloaded = page.waitForResponse((r) => r.url().includes('/transactions?') && r.request().method() === 'GET');
      await dialog.getByRole('button', { name: 'Salvar' }).click();
      await reloaded;
      await expect(dialog).toHaveCount(0);
      await expect(card(page, 'Internet')).toBeVisible();
    }

    async function expectCategory(name: string) {
      await chooseAction(page, 'Internet', 'Editar');
      await expect(category).toContainText(name);
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
      await expect(dialog).toHaveCount(0);
    }

    await changeCategory('Lazer', 'Só esta ocorrência');
    await expectCategory('Lazer');
    await nextMonth.click();
    await expectCategory('Serviços');

    await changeCategory('Moradia', 'Esta e as próximas');
    await expectCategory('Moradia');
    await nextMonth.click();
    await expectCategory('Moradia');
    await previousMonth.click();
    await previousMonth.click();
    await expectCategory('Lazer');
  });

  test('fixo semanal: repete dentro do mês e encerrar mantém o restante do mês', async ({ page, request }) => {
    const { user } = await seed(request);
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');

    const form = await openNewTransaction(page);
    await chooseOption(page, form, 'Tipo', 'Fixo');
    await chooseOption(page, form, 'Repetição', 'Semanal');
    await form.getByLabel('Descrição ou loja').fill('Diarista');
    await chooseAccount(page, form, 'Itaú');
    await chooseOption(page, form, 'Categoria', 'Serviços');
    await form.getByLabel('Valor').fill('15000');
    await fillDate(form.getByLabel('Data da compra'), todayIso());
    await fillDate(form.getByLabel(/vencimento/i), todayIso());
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByRole('dialog', { name: 'Novo lançamento' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Próximo mês' }).click();
    const cards = card(page, 'Diarista');
    await expect(cards.nth(3)).toBeVisible();
    const inMonth = await cards.count();

    await cards.last().getByRole('button', { name: 'Ações para Diarista' }).click();
    await page.getByRole('menuitem', { name: 'Encerrar aqui', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toContainText('As ocorrências até o fim do mês são mantidas');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Encerrar lançamento' }).click();
    await expect(cards).toHaveCount(inMonth);
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();
  });

  test('parcelado no cartão mostra a prévia (33,34 / 33,33 / 33,33) e o vencimento definido pela fatura', async ({ page, request }) => {
    const { user } = await seed(request);
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');

    const form = await openNewTransaction(page);
    await chooseOption(page, form, 'Tipo', 'Parcelado');
    await form.getByLabel('Descrição ou loja').fill('Notebook');
    await chooseAccount(page, form, 'Nubank');
    await chooseOption(page, form, 'Categoria', 'Compras');
    await form.getByLabel('Valor total').fill('10000');
    await form.getByLabel('Quantidade de parcelas').fill('3');
    await fillDate(form.getByLabel('Data da compra'), '2026-11-12');
    await expect(form.getByLabel(/vencimento/i)).toHaveCount(0);
    const preview = form.getByLabel('Prévia das parcelas');
    await expect(preview).toContainText('R$ 33,33');
    await expect(preview).toContainText('R$ 33,34');
    await expect(preview).toContainText('17/12/2026');
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByRole('dialog', { name: 'Novo lançamento' })).toHaveCount(0);

    const groups = (await apiGet(request, user, '/transactions?month=2026-12')) as { content: { amount: string; dueDate: string }[] };
    expect(groups.content.map((t) => t.amount)).toEqual(['33.34']);
    const last = (await apiGet(request, user, '/transactions?month=2027-02')) as { content: { amount: string }[] };
    expect(last.content.map((t) => t.amount)).toEqual(['33.33']);
  });

  test('filtros por status e categoria ficam no painel Filtros', async ({ page, request }) => {
    const { user, checking } = await seed(request);
    const food = await categoryId(request, user, 'Alimentação');
    const leisure = await categoryId(request, user, 'Lazer');
    for (const [description, category] of [['Mercado', food], ['Cinema', leisure]] as const) {
      await apiPost(request, user, '/transaction-groups', {
        description, recurrenceType: 'VARIABLE', totalAmount: '10.00', accountId: checking.id,
        categoryId: category, purchaseDate: todayIso(), firstDueDate: todayIso(),
      });
    }
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');
    await expect(page.getByTestId('transaction-card')).toHaveCount(2);

    await page.getByRole('button', { name: 'Filtros' }).click();
    await chooseOption(page, page, 'Categoria', 'Lazer');
    await page.getByRole('button', { name: 'Aplicar' }).click();

    await expect(page.getByTestId('transaction-card')).toHaveCount(1);
    await expect(card(page, 'Cinema')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Filtros (1)' })).toBeVisible();
  });

  test('valor zerado não salva e preserva o que foi digitado', async ({ page, request }) => {
    const { user } = await seed(request);
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');

    const form = await openNewTransaction(page);
    await form.getByLabel('Descrição ou loja').fill('Padaria');
    await chooseAccount(page, form, 'Itaú');
    await chooseOption(page, form, 'Categoria', 'Alimentação');
    await form.getByLabel('Valor').fill('0');
    await fillDate(form.getByLabel(/vencimento/i), todayIso());
    await form.getByRole('button', { name: 'Salvar' }).click();

    await expect(form.getByText('Informe um valor maior que zero.')).toBeVisible();
    await expect(form.getByLabel('Descrição ou loja')).toHaveValue('Padaria');
  });

  test('edição sobre versão antiga avisa que o registro mudou e recarrega', async ({ page, request }) => {
    const { user, checking } = await seed(request);
    const food = await categoryId(request, user, 'Alimentação');
    const group = await apiPost(request, user, '/transaction-groups', {
      description: 'Luz', recurrenceType: 'VARIABLE', totalAmount: '90.50', accountId: checking.id,
      categoryId: food, purchaseDate: todayIso(), firstDueDate: todayIso(),
    });
    await signIn(page, user.email);
    await openTab(page, 'Lançamentos');
    await expect(card(page, 'Luz')).toContainText('R$ 90,50');

    // outro dispositivo altera o valor (a versão avança) antes de a edição ser salva
    const tx = group.transactions[0];
    const patched = await request.patch(`http://localhost:8080/api/v1/transactions/${tx.id}`, {
      headers: user.headers, data: { amount: '95.00', version: tx.version },
    });
    expect(patched.ok()).toBeTruthy();

    await chooseAction(page, 'Luz', 'Editar');
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    await dialog.getByLabel('Valor').fill('10000');
    await dialog.getByRole('button', { name: 'Salvar' }).click();

    await expect(page.getByRole('alert')).toContainText('alterado em outro dispositivo');
    await expect(card(page, 'Luz')).toContainText('R$ 95,00');
  });
});
