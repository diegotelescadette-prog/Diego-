import { test } from '@playwright/test';
import { admin, enter, expect, reseed } from './helpers';

// V5, Fase 5, entrega 16: descoberta local.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('aba Meu bairro e "Novo no seu bairro" no Descobrir', async ({ page }) => {
  await enter(page, '/', 'cliente'); // mora no Amambaí
  await expect(page.getByTestId('feed-modes').getByRole('link')).toHaveText(['Para você', 'Seguindo', 'Recentes', 'Meu bairro']);
  await page.getByTestId('modo-bairro').click();
  await expect(page).toHaveURL(/aba=meu-bairro/);
  await expect(page.getByTestId('modo-bairro')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('feed-bairro-nome')).toContainText('Amambaí');
  await expect(page.getByTestId('post').filter({ hasText: 'Carlos Hidráulica (demo)' }).first()).toBeVisible(); // atende no Amambaí
  for (const name of await page.getByTestId('post').locator('h3').allInnerTexts()) expect(name).not.toContain('Bia Faxina');

  await page.goto('/descobrir');
  const novo = page.getByTestId('descobrir-novo-bairro');
  await expect(novo.getByRole('heading', { name: 'Novo no seu bairro' })).toBeVisible();
  await expect(novo.getByTestId('descobrir-novo-item').filter({ hasText: 'Casa' }).first()).toContainText('Loja nova');
  await expect(novo.getByRole('link', { name: 'Ver Meu bairro' })).toHaveAttribute('href', '/?aba=meu-bairro');
});

test('aviso semanal: aparece no sino com números e desliga em Minha conta; o agendador exige a chave', async ({ page, request }) => {
  expect((await request.get('/api/cron/bairro')).status()).toBe(401);
  const run = await request.get('/api/cron/bairro', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  expect(run.status()).toBe(200);
  expect(typeof (await run.json()).notified).toBe('number');
  await admin.from('notifications').delete().eq('kind', 'bairro_semana');
  await enter(page, '/conta', 'leitor');
  const leitor = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email?.startsWith('leitor@'))!.id;
  await admin.from('notifications').insert({ user_id: leitor, kind: 'bairro_semana', data: { hood: 'América', posts: 3, pros: 1, shops: 0, events: 0 } });
  await page.goto('/notificacoes');
  const item = page.getByText('Novidades no América esta semana: 3 publicações, 1 profissional novo.');
  await expect(item).toBeVisible();
  await page.goto('/conta');
  await expect(page.getByTestId('hood-pref')).toHaveText('ligado');
  const pref = page.locator('form', { has: page.getByTestId('hood-pref') });
  await pref.getByRole('button', { name: 'Desligar' }).click();
  await expect(page.getByTestId('hood-pref')).toHaveText('desligado');
  await pref.getByRole('button', { name: 'Ligar' }).click();
  await expect(page.getByTestId('hood-pref')).toHaveText('ligado');
});
