import { test } from '@playwright/test';
import { enter, expect } from './helpers';

// Busca de pessoas pelo nome e lista de seguidores com campo de busca.

test('a busca do topo acha pessoas pelo nome, não só profissionais', async ({ page }) => {
  await enter(page, '/buscar?q=Joana', 'leitor');
  const box = page.getByTestId('buscar-pessoas');
  await expect(box.getByTestId('pessoa-item').filter({ hasText: 'Joana Exemplo' })).toBeVisible();
  await page.getByTestId('buscar-pessoas-link').click();
  await expect(page).toHaveURL(/\/pessoas\?q=Joana/);
  await expect(page.getByTestId('pessoas-lista').getByTestId('pessoa-item')).toHaveCount(2);
  await expect(page.getByTestId('pessoas-lista')).toContainText('Profissional verificado');
  await expect(page.locator('main')).not.toContainText(/\(67\)|9\d{4}-\d{4}|@demo/);
  await page.getByTestId('pessoa-item').filter({ hasText: 'Joana Exemplo' }).click();
  await expect(page).toHaveURL(/\/pessoa\//);
});

test('Rede e Perfil mostram seguidores e seguindo; a lista tem busca', async ({ page }) => {
  await enter(page, '/rede', 'lojista');
  await expect(page.getByTestId('busca-pessoas')).toBeVisible();
  await page.getByTestId('link-meus-seguidores').click();
  await expect(page).toHaveURL(/\/rede\/seguidores$/);
  const list = page.getByTestId('seguidores');
  await expect(list.getByTestId('seguidores-item')).toContainText(['Léo Leitor']);
  await expect(list).toContainText('Segue a sua loja');
  await page.getByTestId('seguidores-busca').fill('xyz');
  await expect(page.getByTestId('seguidores-nada')).toBeVisible();
  await page.getByTestId('seguidores-busca').fill('leo');
  await expect(list.getByTestId('seguidores-item')).toHaveCount(1);
  await page.goto('/perfil');
  await page.getByTestId('link-seguindo').click();
  await expect(page.getByTestId('seguindo-vazio')).toBeVisible();
});
