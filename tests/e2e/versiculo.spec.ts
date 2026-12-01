import { test } from '@playwright/test';
import { enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('versículo do dia na Início e no sino; desligar em Minha conta tira os dois', async ({ page, request }) => {
  await enter(page, '/', 'leitor');
  const card = page.getByTestId('home-versiculo');
  await expect(card.getByRole('heading', { name: 'Versículo do dia' })).toBeVisible();
  await expect(card.getByTestId('verse-ref')).toHaveText(/^[1-3]? ?[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+ \d+:\d+(-\d+)?$/);
  await expect(page.getByTestId('home-dawn').getByTestId('home-versiculo')).toBeVisible();
  await expect(page.getByTestId('verse-credit')).toContainText('Bíblia Livre');
  await page.goto('/notificacoes');
  await expect(page.getByTestId('notifications')).toContainText('Versículo do dia:');

  await page.goto('/conta');
  const box = page.getByTestId('avisos');
  await expect(box.getByTestId('verse-pref')).toHaveText('ligado');
  await page.locator('form', { has: page.getByTestId('verse-pref') }).getByRole('button', { name: 'Desligar' }).click();
  await expect(page.getByTestId('verse-pref')).toHaveText('desligado');
  await page.goto('/');
  await expect(page.getByTestId('home-versiculo')).toHaveCount(0);
  await expect(page.getByTestId('home-dawn')).toContainText('Gente de confiança, perto de você.');

  // o envio diário só roda com a chave do agendador
  expect((await request.get('/api/cron/versiculo')).status()).toBe(401);
  const run = await request.get('/api/cron/versiculo', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  expect(run.status()).toBe(200);
  expect((await run.json()).ref).toMatch(/\d+:\d+/);
});
