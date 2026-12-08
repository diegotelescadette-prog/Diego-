import { test } from '@playwright/test';
import { enter, expect, reseed } from './helpers';

// V5, Fase 5, entrega 15: pessoas que você talvez conheça.
test.describe.configure({ mode: 'serial' });
test.beforeEach(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('Rede sugere pessoas com o motivo; Conectar e "Agora não" tiram da lista', async ({ page }) => {
  await enter(page, '/rede', 'leitor');
  const box = page.getByTestId('rede-sugestoes');
  await expect(box.getByRole('heading', { name: 'Pessoas que você talvez conheça' })).toBeVisible();
  const cliente = box.getByTestId('sugestao').filter({ hasText: 'Ana Cliente' });
  await expect(cliente.getByTestId('sugestao-motivo')).toHaveText('Participa de um grupo com você');
  expect(await box.innerText()).not.toMatch(/\(?\d{2}\)?\s?9?\d{4}-?\d{4}|@/);

  await cliente.getByTestId('sugestao-dispensar').click();
  await expect(page.getByTestId('rede-msg')).toContainText('não aparece nas sugestões por 90 dias');
  await expect(page.getByTestId('sugestao').filter({ hasText: 'Ana Cliente' })).toHaveCount(0);

  const outra = page.getByTestId('sugestao').first();
  const nome = (await outra.locator('.font-semibold').first().innerText()).trim();
  await outra.getByTestId('sugestao-conectar').click();
  await expect(page.getByTestId('rede-msg')).toContainText('Pedido de conexão enviado');
  await expect(page.getByTestId('sugestao').filter({ hasText: nome })).toHaveCount(0);
});

test('o feed mostra as sugestões no meio das publicações, com "Ver todas"', async ({ page }) => {
  await enter(page, '/', 'leitor');
  // no computador largo as sugestões ficam na coluna da direita; no celular, no meio do feed
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  const card = page.getByTestId(wide ? 'side-sugestoes' : 'feed-sugestoes');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('sugestao').first()).toBeVisible();
  await expect(card.getByRole('link', { name: 'Ver todas' })).toHaveAttribute('href', '/rede#sugestoes');
  // depois de publicações, nunca antes da primeira
  const order = await page.locator('[data-testid="post"], [data-testid="feed-sugestoes"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order[0]).toBe('post');
  // com filtro, não aparece
  await page.goto('/?tipo=trabalho');
  await expect(page.getByTestId('feed-sugestoes')).toHaveCount(0);
});
