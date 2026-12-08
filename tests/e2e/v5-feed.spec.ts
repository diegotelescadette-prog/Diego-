import { test } from '@playwright/test';
import sharp from 'sharp';
import { admin, demoEmail, enter, expect, reseed } from './helpers';

// V5, Fase 1, entrega 2: feed novo (abas, folha de publicar, foto da conta e carregamento contínuo).
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('abas Para você · Seguindo · Recentes; Recentes em ordem de chegada', async ({ page }) => {
  await enter(page, '/', 'cliente');
  await expect(page.getByTestId('modo-para_voce')).toHaveAttribute('aria-current', 'page');
  expect(await page.getByTestId('post').count()).toBeGreaterThanOrEqual(3);
  await page.getByTestId('modo-recentes').click();
  await expect(page).toHaveURL(/aba=recentes/);
  await expect(page.getByTestId('modo-recentes')).toHaveAttribute('aria-current', 'page');
  const times = await page.getByTestId('post').locator('time').evaluateAll((ts) => ts.map((t) => t.getAttribute('datetime')!));
  expect([...times].sort().reverse()).toEqual(times);
  // a data completa aparece ao passar o dedo/mouse (horário de Campo Grande)
  await expect(page.getByTestId('post').first().locator('time')).toHaveAttribute('title', /\d{2}:\d{2}/);
  // Seguindo: a Ana está conectada ao Carlos, então os posts dele aparecem
  await page.getByTestId('modo-seguindo').click();
  await expect(page.getByTestId('modo-seguindo')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('post').filter({ hasText: 'Carlos Hidráulica' }).first()).toBeVisible();
  for (const name of await page.getByTestId('post').locator('h3').allInnerTexts()) expect(name).not.toContain('Ana Cliente');
  // o filtro por tipo mantém a aba
  await page.getByTestId('feed-filters-btn').click();
  await page.getByTestId('feed-tabs').getByRole('link', { name: 'Trabalhos' }).click();
  await expect(page).toHaveURL(/aba=seguindo/);
  await expect(page).toHaveURL(/tipo=trabalho/);
});

test('"O que você quer compartilhar hoje?" abre as formas de publicar', async ({ page }) => {
  await enter(page, '/', 'cliente');
  await page.getByTestId('home-compose').click();
  const sheet = page.getByTestId('compose-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('link')).toContainText(['Publicar texto', 'Publicar foto ou carrossel', 'Publicar vídeo', 'Mostrar trabalho realizado', 'Pedir indicação', 'Divulgar negócio', 'Publicar novidade da loja', 'Compartilhar oportunidade', 'Momento', 'Marcar encontro', 'Criar evento']);
  await page.getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet).toBeHidden();
  await page.getByTestId('home-compose').click();
  await sheet.getByTestId('compor-indicacao').click();
  await expect(page).toHaveURL(/\/publicar\?tipo=pedido$/);
});

test('conta comum põe foto: aparece no topo e nas publicações', async ({ page }) => {
  await enter(page, '/perfil', 'cliente');
  const png = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#f47b20' } }).png().toBuffer();
  await page.locator('#member-photo-input').setInputFiles({ name: 'eu.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByTestId('member-photo-msg')).toHaveText('Foto atualizada.');
  await expect(page.getByTestId('member-photo-img')).toBeVisible();
  await page.goto('/?aba=recentes');
  await expect(page.getByTestId('top-me').locator('img')).toHaveAttribute('src', /\/member-[0-9a-f-]+\.webp$/);
  // publicação da Ana (conta comum) mostra a foto dela
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const ana = users.users.find((u) => u.email === demoEmail('cliente'))!.id;
  await admin.from('posts').insert({ author_id: ana, kind: 'dia_a_dia', body: 'Testando a foto nova no feed.' });
  await page.reload();
  const mine = page.getByTestId('post').filter({ hasText: 'Testando a foto nova no feed.' });
  await expect(mine.locator('img[alt^="Foto de"]').first()).toHaveAttribute('src', /\/member-/);
});

test('carregamento contínuo: mais publicações aparecem ao rolar, sem repetir, até "Você está em dia"', async ({ page }) => {
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const joana = users.users.find((u) => u.email === demoEmail('candidata'))!.id;
  const now = Date.now();
  await admin.from('posts').insert(Array.from({ length: 20 }, (_, i) => ({
    author_id: joana, kind: 'dia_a_dia', body: `Publicação de rolagem número ${i + 1}.`, created_at: new Date(now - (i + 1) * 60_000).toISOString(),
  })));
  await enter(page, '/?aba=recentes', 'leitor');
  const posts = page.getByTestId('post');
  await expect(posts).toHaveCount(12);
  await page.getByTestId('load-more').scrollIntoViewIfNeeded();
  await expect.poll(() => posts.count()).toBeGreaterThan(12);
  await page.getByTestId('feed-end').or(page.getByTestId('load-more')).last().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('feed-end')).toBeVisible({ timeout: 15_000 });
  const ids = await posts.evaluateAll((as) => as.map((a) => a.getAttribute('data-post-id')));
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length).toBeGreaterThanOrEqual(25);
  // Para você também pagina (por posição), sem repetir
  await page.goto('/');
  await page.getByTestId('load-more').scrollIntoViewIfNeeded();
  await expect.poll(() => posts.count()).toBeGreaterThan(12);
  const ids2 = await posts.evaluateAll((as) => as.map((a) => a.getAttribute('data-post-id')));
  expect(new Set(ids2).size).toBe(ids2.length);
});
