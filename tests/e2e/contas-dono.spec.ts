import { test } from '@playwright/test';
import { enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('dono vê as contas, bane com motivo e desfaz; outra conta não abre', async ({ page, browser }) => {
  await enter(page, '/admin', 'admin');
  await page.getByTestId('admin-contas').click();
  await expect(page).toHaveURL(/\/admin\/contas$/);
  await page.getByLabel('Buscar por nome ou e-mail').fill('lojista@');
  await page.getByRole('button', { name: 'Buscar' }).click();
  const card = page.getByTestId('conta');
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId('conta-email')).toHaveText('lojista@demo.resolveaqui.test');
  await card.getByText('Banir conta').click();
  await card.getByLabel('Motivo do banimento').fill('Anúncio falso repetido');
  await card.getByLabel('Prazo').selectOption('30');
  await card.getByRole('button', { name: 'Banir' }).click();
  await expect(page.getByTestId('contas-msg')).toContainText('Conta banida');
  await expect(page.getByTestId('conta').getByTestId('conta-banida')).toBeVisible();
  await expect(page.getByTestId('conta')).toContainText('Motivo: Anúncio falso repetido');
  await page.getByRole('button', { name: 'Desfazer banimento' }).click();
  await expect(page.getByTestId('contas-msg')).toContainText('Banimento desfeito');
  await page.goto('/admin?aba=historico');
  await expect(page.getByText('Baniu conta').first()).toBeVisible();

  const o = await (await browser.newContext()).newPage();
  await enter(o, '/admin/contas', 'cliente');
  await expect(o.getByTestId('acesso-restrito')).toBeVisible();
});
