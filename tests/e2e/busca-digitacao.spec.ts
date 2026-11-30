import { test } from '@playwright/test';
import { enter, expect } from './helpers';

test('busca com erro de digitação mostra o serviço certo e avisa a correção', async ({ page }) => {
  await enter(page, '/buscar?q=eletrisista');
  await expect(page.getByTestId('matched-services')).toContainText('Mostrando resultados para Eletricista');
  await expect(page.getByTestId('provider-card').filter({ hasText: 'Elétrica Pantanal' })).toBeVisible();
  await page.goto('/buscar?q=eletricista');
  await expect(page.getByTestId('matched-services')).toContainText('inclui: Eletricista');
});
