import { Page, expect, test } from '@playwright/test';
import { createAccount, register, todayIso, uniqueEmail, chooseAccount, chooseOption, fillDate } from './support';

async function newTransaction(
  page: Page,
  fields: { description: string; account: string; category: string; cents: string; recurrence?: string; frequency?: string; due: string; installments?: string },
) {
  await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
  const form = page.locator('gef-group-form');
  if (fields.recurrence) {
    await chooseOption(page, form, 'Tipo', { FIXED: 'Fixo', INSTALLMENT: 'Parcelado', VARIABLE: 'Avulso' }[fields.recurrence]);
  }
  if (fields.frequency) {
    await chooseOption(page, form, 'Repetição', fields.frequency);
  }
  await form.getByLabel('Descrição ou loja').fill(fields.description);
  await chooseAccount(page, form, fields.account);
  await chooseOption(page, form, 'Categoria', fields.category);
  await form.getByLabel('Valor').fill(fields.cents);
  if (fields.installments) {
    await form.getByLabel('Quantidade de parcelas').fill(fields.installments);
  }
  await fillDate(form.getByLabel('Data da compra'), fields.due);
  await fillDate(form.getByLabel(/vencimento/i), fields.due);
  if (!fields.recurrence && fields.due === todayIso()) {
    // avulso de hoje oferece "dar baixa hoje" (ligado por padrão): estes testes cobrem o fluxo pendente
    await form.getByLabel('Já paguei, dar baixa hoje').uncheck();
  }
  await form.getByRole('button', { name: 'Salvar' }).click();
  // O formulário só fecha com a resposta: sem esperar, o próximo cadastro preencheria o que ainda está aberto.
  await expect(form).toHaveCount(0);
}

async function chooseAction(page: Page, description: string, action: string) {
  await page.getByRole('button', { name: `Ações para ${description}` }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

test.describe('receitas e despesas', () => {
  test('avulso: cadastra, paga, desfaz o pagamento e exclui', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.getByRole('link', { name: 'Lançamentos' }).click();
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();

    await newTransaction(page, { description: 'Mercado', account: 'Itaú', category: 'Alimentação', cents: '15000', due: todayIso() });
    const row = page.getByRole('row', { name: /Mercado/ });
    await expect(row).toContainText('R$ 150,00');
    await expect(row).toContainText('Pend');

    await chooseAction(page, 'Mercado', 'Pagar');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByRole('row', { name: /Mercado/ })).toContainText('Pago');

    await chooseAction(page, 'Mercado', 'Desfazer');
    await expect(page.getByRole('row', { name: /Mercado/ })).toContainText('Pend');

    await chooseAction(page, 'Mercado', 'Excluir');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('1 lançamento(s)');
    await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(page.getByRole('row', { name: /Mercado/ })).toHaveCount(1);

    await chooseAction(page, 'Mercado', 'Excluir');
    await confirm.getByRole('button', { name: 'Excluir "Mercado"' }).click();
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();
  });

  test('edita descrição de pendente e pago e pesquisa por descrição', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.getByRole('link', { name: 'Lançamentos' }).click();

    await newTransaction(page, { description: 'Mercado Bairro', account: 'Itaú', category: 'Alimentação', cents: '12000', due: todayIso() });
    await newTransaction(page, { description: 'Cinema Shopping', account: 'Itaú', category: 'Lazer', cents: '4500', due: todayIso() });

    // edita descrição de lançamento pendente
    await chooseAction(page, 'Mercado Bairro', 'Editar');
    const editDialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    await editDialog.getByLabel('Descrição').fill('Supermercado Central');
    await editDialog.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByRole('row', { name: /Supermercado Central/ })).toBeVisible();

    // paga e edita apenas a descrição do lançamento pago
    await chooseAction(page, 'Supermercado Central', 'Pagar');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByRole('row', { name: /Supermercado Central/ })).toContainText('Pago');

    await chooseAction(page, 'Supermercado Central', 'Editar');
    await expect(editDialog.getByLabel('Descrição')).toBeVisible();
    await expect(editDialog.getByLabel('Valor')).toHaveCount(0);
    await editDialog.getByLabel('Descrição').fill('Feira Orgânica');
    await editDialog.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByRole('row', { name: /Feira Orgânica/ })).toContainText('Pago');

    // pesquisa por descrição e limpa busca
    const search = page.getByLabel('Pesquisar por descrição');
    await search.fill('cinema');
    await expect(page.getByRole('row', { name: /Cinema Shopping/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /Feira Orgânica/ })).toHaveCount(0);

    await search.fill('inexistente');
    await expect(page.getByText('Nenhum lançamento encontrado')).toBeVisible();
    await page.getByRole('button', { name: 'Limpar busca' }).first().click();
    await expect(page.getByRole('row', { name: /Feira Orgânica/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /Cinema Shopping/ })).toBeVisible();
  });

  test('fixo: repete nos meses seguintes e pode ser encerrado', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.getByRole('link', { name: 'Lançamentos' }).click();

    await newTransaction(page, { description: 'Internet', account: 'Itaú', category: 'Serviços', cents: '9990', recurrence: 'FIXED', due: todayIso() });
    await expect(page.getByRole('row', { name: /Internet/ })).toContainText('Fixo');

    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByRole('row', { name: /Internet/ })).toContainText('R$ 99,90');

    // encerra no mês corrente: o mês seguinte fica sem a ocorrência
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    await chooseAction(page, 'Internet', 'Encerrar aqui');
    await expect(page.getByRole('alertdialog')).toContainText('As ocorrências pendentes depois deste mês serão removidas');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Encerrar lançamento' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();
  });

  test('fixo semanal: repete dentro do mês e reajusta desta ocorrência em diante', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.getByRole('link', { name: 'Lançamentos' }).click();

    await newTransaction(page, { description: 'Feira', account: 'Itaú', category: 'Alimentação', cents: '5000', recurrence: 'FIXED', frequency: 'Semanal', due: todayIso() });
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    // lista do vencimento mais recente ao mais antigo; todo mês tem ao menos quatro semanas
    const rows = page.getByRole('row', { name: /Feira/ });
    await expect(rows.nth(3)).toBeVisible();

    await rows.nth(1).getByRole('button', { name: 'Ações para Feira' }).click();
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    await dialog.getByLabel('Valor').fill('6000');
    await expect(dialog.getByRole('radio', { name: 'Só esta ocorrência' })).toBeChecked();
    await dialog.getByRole('radio', { name: 'Esta e as próximas' }).check();
    await expect(dialog).toContainText('Sobrescreve ajustes pontuais');
    await dialog.getByRole('button', { name: 'Salvar' }).click();

    await expect(rows.nth(0)).toContainText('R$ 60,00');
    await expect(rows.nth(1)).toContainText('R$ 60,00');
    await expect(rows.nth(2)).toContainText('R$ 50,00');
  });

  test('fixo: troca a categoria só nesta ocorrência ou nesta e nas próximas', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.getByRole('link', { name: 'Lançamentos' }).click();

    await newTransaction(page, { description: 'Internet', account: 'Itaú', category: 'Serviços', cents: '9990', recurrence: 'FIXED', due: todayIso() });
    const row = page.getByRole('row', { name: /Internet/ });
    const dialog = page.getByRole('dialog', { name: 'Ação no lançamento' });
    const category = dialog.getByTestId('edit-category');
    const nextMonth = page.getByRole('button', { name: 'Próximo mês' });
    const previousMonth = page.getByRole('button', { name: 'Mês anterior' });

    async function changeCategory(name: string, scope: 'Só esta ocorrência' | 'Esta e as próximas') {
      await chooseAction(page, 'Internet', 'Editar');
      await chooseOption(page, dialog, 'Categoria', name);
      await expect(dialog.getByRole('radio', { name: 'Só esta ocorrência' })).toBeChecked();
      await dialog.getByRole('radio', { name: scope }).check();
      // A lista fica na tela durante a recarga: sem esperar a resposta, o menu seguinte usaria a versão antiga.
      const reloaded = page.waitForResponse((r) => r.url().includes('/transactions?') && r.request().method() === 'GET');
      await dialog.getByRole('button', { name: 'Salvar' }).click();
      await reloaded;
      await expect(dialog).toHaveCount(0);
      await expect(row).toBeVisible();
    }

    async function expectCategory(name: string) {
      await chooseAction(page, 'Internet', 'Editar');
      await expect(category).toContainText(name);
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
    }

    await expect(row).toBeVisible();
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

  test('fixo anual: não aparece no mês seguinte', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.getByRole('link', { name: 'Lançamentos' }).click();

    await newTransaction(page, { description: 'IPVA', account: 'Itaú', category: 'Serviços', cents: '120000', recurrence: 'FIXED', frequency: 'Anual', due: todayIso() });
    await expect(page.getByRole('row', { name: /IPVA/ })).toContainText('Fixo');
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByText('Nenhum lançamento neste mês')).toBeVisible();
  });

  test('cartão: o vencimento é definido pela fatura', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Nubank', 'CREDIT_CARD', { closing: 10, due: 17 });
    await page.getByRole('link', { name: 'Lançamentos' }).click();
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const form = page.locator('gef-group-form');
    await chooseAccount(page, form, 'Nubank');
    await fillDate(form.getByLabel('Data da compra'), '2026-11-12');
    await expect(form.getByText('Vence em 17/12/2026 (definido pela fatura do cartão).')).toBeVisible();
    await expect(form.getByLabel(/vencimento/i)).toHaveCount(0);
  });

  test('vencimento digitado pela metade e depois oculto (cartão) não trava o envio', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await createAccount(page, 'Nubank', 'CREDIT_CARD', { closing: 10, due: 17 }, { bank: 'Itaú' });
    await page.getByRole('link', { name: 'Lançamentos' }).click();
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const form = page.locator('gef-group-form');
    await chooseAccount(page, form, 'Itaú');
    await form.getByLabel(/vencimento/i).fill('3101'); // data incompleta
    await chooseAccount(page, form, 'Nubank'); // o campo some do formulário

    await form.getByLabel('Descrição ou loja').fill('Compra no cartão');
    await chooseOption(page, form, 'Categoria', 'Compras');
    await form.getByLabel('Valor').fill('1000');
    const created = page.waitForResponse((r) => r.url().includes('/transaction-groups') && r.request().method() === 'POST');
    await form.getByRole('button', { name: 'Salvar' }).click();
    expect((await created).status()).toBe(201);
  });

  test('parcelado: carnê em 3 parcelas aparece mês a mês com o resto de centavos na primeira', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Itaú', 'CHECKING');
    await page.getByRole('link', { name: 'Lançamentos' }).click();

    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const form = page.locator('gef-group-form');
    await chooseOption(page, form, 'Tipo', 'Parcelado');
    await form.getByLabel('Descrição ou loja').fill('Notebook');
    await chooseAccount(page, form, 'Itaú');
    await chooseOption(page, form, 'Categoria', 'Compras');
    await form.getByLabel('Valor total').fill('10000'); // R$ 100,00
    await form.getByLabel('Quantidade de parcelas').fill('3');
    await fillDate(form.getByLabel('Data da compra'), todayIso());
    await fillDate(form.getByLabel(/vencimento/i), todayIso());
    const preview = form.getByLabel('Prévia das parcelas');
    await expect(preview).toContainText('R$ 33,33');
    await expect(preview).toContainText('R$ 33,34');
    await form.getByRole('button', { name: 'Salvar' }).click();

    await expect(page.getByRole('row', { name: /Notebook/ })).toContainText('1/3');
    await expect(page.getByRole('row', { name: /Notebook/ })).toContainText('R$ 33,34');
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByRole('row', { name: /Notebook/ })).toContainText('2/3');
    await expect(page.getByRole('row', { name: /Notebook/ })).toContainText('R$ 33,33');
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(page.getByRole('row', { name: /Notebook/ })).toContainText('3/3');
    await expect(page.getByRole('row', { name: /Notebook/ })).toContainText('R$ 33,33');
  });

  test('parcelado no cartão pelo valor da parcela: 10 × R$ 100,00 mostra as faturas e envia o total', async ({ page }) => {
    await register(page, uniqueEmail());
    await createAccount(page, 'Nubank', 'CREDIT_CARD', { closing: 10, due: 17 });
    await page.getByRole('link', { name: 'Lançamentos' }).click();

    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const form = page.locator('gef-group-form');
    await chooseOption(page, form, 'Tipo', 'Parcelado');
    await form.getByLabel('Descrição ou loja').fill('Geladeira');
    await chooseAccount(page, form, 'Nubank');
    await chooseOption(page, form, 'Categoria', 'Compras');
    await form.getByRole('button', { name: 'Valor da parcela' }).click();
    await form.getByLabel('Valor da parcela').fill('10000'); // R$ 100,00 por parcela
    await form.getByLabel('Quantidade de parcelas').fill('10');
    await fillDate(form.getByLabel('Data da compra'), '2026-11-05');
    await expect(form.getByTestId('installment-summary')).toHaveText('10 × R$ 100,00 = R$ 1.000,00');
    const preview = form.getByLabel('Prévia das parcelas');
    await expect(preview).toContainText('nov/2026 · vence 17/11');
    await expect(preview).toContainText('ago/2027 · vence 17/08');
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByRole('dialog', { name: 'Novo lançamento' })).toHaveCount(0);
  });
});
