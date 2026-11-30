import { test } from '@playwright/test';
import { enter, expect } from './helpers';

test('início mostra os destaques da semana com pontos e nível', async ({ page }) => {
  await enter(page, '/descobrir', 'leitor');
  const box = page.getByTestId('home-destaques');
  await expect(box.getByRole('heading', { name: 'Destaques da semana' })).toBeVisible();
  const first = box.getByTestId('home-destaque').first();
  await expect(first).toContainText('Elétrica Pantanal');
  await expect(first.getByTestId('destaque-pontos')).toHaveText(/\+\d+ pontos na semana · (Ativo|Destaque|Referência|Iniciante)/);
  await first.click();
  await expect(page).toHaveURL(/\/p\/pantanal-demo/);
});

test('perfil mostra dicas antes de contratar e o atalho para denunciar abre o formulário', async ({ page, browser }) => {
  await enter(page, '/p/pantanal-demo', 'leitor');
  const tips = page.getByTestId('safety-tips');
  await expect(tips.getByRole('heading', { name: 'Antes de contratar' })).toBeVisible();
  await expect(tips).toContainText('Pix adiantado');
  await tips.getByTestId('report-link').click();
  await expect(page).toHaveURL(/denunciar=1/);
  await expect(page.getByLabel('Motivo')).toBeVisible();

  // o dono do perfil não vê as dicas nem o botão de denúncia
  const own = await (await browser.newContext()).newPage();
  await enter(own, '/p/pantanal-demo', 'prestador-pantanal');
  await expect(own.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(own.getByTestId('safety-tips')).toHaveCount(0);
});

test('publicação de trabalho mostra o nível de quem publicou', async ({ page }) => {
  await enter(page, '/p/pantanal-demo?aba=publicacoes', 'leitor');
  await expect(page.getByTestId('post-level').first()).toHaveText(/^Nível (Ativo|Destaque|Referência)$/);
});
