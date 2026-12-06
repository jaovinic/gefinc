import { expect, test } from '@playwright/test';
import { chooseAction, register, uniqueEmail } from './support';

test('categorias iniciais, criação, edição e exclusão', async ({ page }) => {
  await register(page, uniqueEmail());
  await page.getByRole('link', { name: 'Categorias' }).click();

  await expect(page.getByText('Alimentação')).toBeVisible();
  await expect(page.getByText('Salário')).toBeVisible();

  await page.getByRole('button', { name: 'Nova categoria' }).click();
  await page.getByLabel('Nome').fill('Pets');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Pets' })).toBeVisible();

  await chooseAction(page, 'Pets', 'Editar');
  await page.getByLabel('Nome').fill('Animais');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Animais' })).toBeVisible();

  await chooseAction(page, 'Animais', 'Excluir');
  await expect(page.getByRole('alertdialog')).toContainText('será excluída definitivamente');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir categoria "Animais"' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Animais' })).toHaveCount(0);
});
