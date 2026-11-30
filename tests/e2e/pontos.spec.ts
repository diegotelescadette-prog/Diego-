import { test } from '@playwright/test';
import { enter, expect } from './helpers';

test('prestador vê os pontos no painel; quem busca vê no card e no perfil; regras explicadas', async ({ page, browser }) => {
  await enter(page, '/painel', 'prestador-pantanal');
  const box = page.getByTestId('my-points');
  await expect(box.getByRole('heading', { name: 'Seus pontos' })).toBeVisible();
  await expect(box.getByTestId('my-points-total')).toHaveText(/^\d+ pontos$/);
  await expect(box.getByTestId('my-level')).toHaveText(/Iniciante|Ativo|Destaque|Referência/);
  await expect(box.getByTestId('my-points-rows')).toContainText('Verificação aprovada');
  await expect(box.getByTestId('my-points-rows')).toContainText('+50');
  await page.goto('/publicar?tipo=trabalho');
  await expect(page.getByTestId('points-hint')).toContainText('vale 10 pontos');

  const o = await (await browser.newContext()).newPage();
  await enter(o, '/buscar?q=eletricista', 'leitor');
  const card = o.getByTestId('provider-card').filter({ hasText: 'Elétrica Pantanal' });
  await expect(card.getByTestId('card-points')).toHaveText(/^\d+ pontos · (Iniciante|Ativo|Destaque|Referência)$/);
  await o.goto('/p/pantanal-demo');
  await expect(o.getByTestId('profile-points')).toContainText('pontos');
  await o.getByTestId('profile-points').getByRole('link').click();
  await expect(o).toHaveURL(/\/pontos$/);
  await expect(o.getByRole('heading', { name: 'Como funcionam os pontos' })).toBeVisible();
  await expect(o.getByTestId('point-rules').getByRole('listitem')).toHaveCount(8);
});
