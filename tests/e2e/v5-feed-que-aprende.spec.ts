import { test } from '@playwright/test';
import { enter, expect, reseed } from './helpers';

// V5, Fase 5, entrega 14: feed que aprende.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('reagir ensina o Para você e o card diz por que apareceu', async ({ page }) => {
  await enter(page, '/', 'leitor');
  const pant = page.getByTestId('post').filter({ hasText: 'Elétrica Pantanal (demo)' }).first();
  await expect(pant).toBeVisible();
  await pant.getByTestId('react-main').click();
  await expect(pant.getByTestId('react-main')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(page.getByTestId('post-reason').filter({ hasText: 'Porque você se interessa por Elétrica e climatização' }).first()).toBeVisible();
  // a linha só aparece no Para você
  await page.getByTestId('modo-recentes').click();
  await expect(page).toHaveURL(/aba=/);
  await expect(page.getByTestId('post').first()).toBeVisible();
  await expect(page.getByTestId('post-reason')).toHaveCount(0);
});

const by = (page: import('@playwright/test').Page, name: string) =>
  page.getByTestId('post').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) });

test('"Não quero ver isso" e "Mostrar menos" somem na hora, com Desfazer, e ficam em Minha conta', async ({ page }) => {
  await enter(page, '/', 'leitor');
  const bia = by(page, 'Bia Faxina (demo)').first();
  await bia.getByRole('button', { name: 'Mais opções da publicação' }).click();
  await bia.getByTestId('post-hide').click();
  const hidden = page.getByTestId('post-hidden');
  await expect(hidden).toContainText('Publicação ocultada');
  await hidden.getByTestId('post-unhide').click();
  await expect(by(page, 'Bia Faxina (demo)').first()).toBeVisible();
  // ocultar de verdade: some depois de recarregar
  await by(page, 'Bia Faxina (demo)').first().getByRole('button', { name: 'Mais opções da publicação' }).click();
  await page.getByTestId('post-hide').first().click();
  await expect(page.getByTestId('post-hidden')).toBeVisible();
  await page.reload();
  await expect(by(page, 'Bia Faxina (demo)')).toHaveCount(0);

  // mostrar menos de um autor
  const carlos = by(page, 'Carlos Hidráulica (demo)').first();
  await carlos.getByRole('button', { name: 'Mais opções da publicação' }).click();
  await carlos.getByTestId('post-mute').click();
  await expect(page.getByTestId('post-hidden')).toContainText('Você verá menos publicações de Carlos pelos próximos 30 dias');
  await page.reload();
  await expect(by(page, 'Carlos Hidráulica (demo)')).toHaveCount(0);

  // Minha conta: desfazer
  await page.goto('/conta');
  const box = page.getByTestId('conta-feed');
  await expect(box.getByTestId('conta-feed-mute')).toContainText('Carlos Hidráulica (demo)');
  await expect(box.getByTestId('conta-feed-posts')).toContainText('1 publicação ocultada');
  await box.getByTestId('conta-feed-mute').getByRole('button', { name: 'Desfazer' }).click();
  await expect(page).toHaveURL(/feed=1/);
  await expect(box.getByTestId('conta-feed-mute')).toHaveCount(0);
  await box.getByTestId('conta-feed-posts').getByRole('button', { name: 'Mostrar de novo' }).click();
  await expect(box).toContainText('Nada ocultado');
  await page.goto('/');
  await expect(by(page, 'Carlos Hidráulica (demo)').first()).toBeVisible();
  await expect(by(page, 'Bia Faxina (demo)').first()).toBeVisible();
});
