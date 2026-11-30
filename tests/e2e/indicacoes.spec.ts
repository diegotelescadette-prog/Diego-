import { test } from '@playwright/test';
import { enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('indicar um profissional com recado, trocar e retirar', async ({ page }) => {
  await enter(page, '/p/carlos-demo', 'leitor');
  const box = page.getByTestId('recommendations');
  await expect(box.getByTestId('rec-total')).toHaveText('Indicado por 1 pessoa');
  await expect(box.getByTestId('rec-network')).toHaveCount(0);
  await box.getByTestId('rec-open').click();
  await box.getByLabel('Recado (opcional)').fill('Seu idiota');
  await box.getByRole('button', { name: 'Indicar' }).click();
  await expect(box.getByTestId('rec-msg')).toContainText('palavra que não é aceita');
  await box.getByLabel('Recado (opcional)').fill('Chegou no horário e deixou tudo limpo.');
  await box.getByRole('button', { name: 'Indicar' }).click();
  await expect(box.getByTestId('rec-msg')).toContainText('Obrigado pela indicação');
  await expect(box.getByTestId('rec-total')).toHaveText('Indicado por 2 pessoas');
  await expect(box.getByTestId('rec-notes')).toContainText('Chegou no horário e deixou tudo limpo.');
  await expect(box.getByTestId('rec-open')).toHaveText('Você indicou. Trocar o recado ou retirar');
  await box.getByRole('button', { name: 'Retirar indicação' }).click();
  await expect(box.getByTestId('rec-msg')).toHaveText('Indicação retirada.');
  await expect(box.getByTestId('rec-total')).toHaveText('Indicado por 1 pessoa');
});

test('quem tem conexão que indicou vê na Início e no perfil', async ({ page }) => {
  await enter(page, '/descobrir', 'contratante');
  const sec = page.getByTestId('home-indicados');
  await expect(sec.getByRole('heading', { name: 'Indicados pela sua rede' })).toBeVisible();
  await expect(sec.getByTestId('home-indicado')).toHaveCount(2);
  await sec.getByTestId('home-indicado').filter({ hasText: 'Carlos' }).click();
  await expect(page).toHaveURL(/\/p\/carlos-demo$/);
  await expect(page.getByTestId('rec-network')).toHaveText('Joana Exemplo (demo) indicou');
  await expect(page.getByTestId('rec-notes')).toContainText('sua conexão');
});
