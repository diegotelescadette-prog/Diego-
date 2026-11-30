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

test('admin vê os números de cada área; dono baixa a planilha de contas e o download fica no histórico', async ({ page, browser }) => {
  await enter(page, '/admin', 'admin');
  const nums = page.getByTestId('numeros');
  await expect(nums.getByRole('heading', { name: 'Números de cada área' })).toBeVisible();
  await expect(nums.getByTestId('num-Contas novas').getByTestId('num-total')).not.toHaveText('0');
  await page.goto('/admin/contas?f=novas_7');
  await expect(page.getByTestId('contas-planilha')).toHaveAttribute('href', '/admin/contas/planilha?f=novas_7');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.goto('/admin/contas').then(() => page.getByTestId('contas-planilha').click())]);
  expect(dl.suggestedFilename()).toMatch(/^contas-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await (await import('node:fs/promises')).readFile((await dl.path())!, 'utf8');
  expect(text.split('\r\n')[0]).toBe('﻿Nome;Nome público;E-mail;Cadastro;Último acesso;E-mail confirmado;Prestador;Admin;Banida até;Motivo do banimento');
  expect(text).toContain('lojista@demo.resolveaqui.test');
  await page.goto('/admin?aba=historico');
  await expect(page.getByText('Baixou planilha de contas').first()).toBeVisible();

  const o = await (await browser.newContext()).newPage();
  await enter(o, '/admin', 'cliente');
  const r = await o.request.get('/admin/contas/planilha');
  expect(r.status()).toBe(403);
});
