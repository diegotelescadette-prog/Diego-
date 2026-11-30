import path from 'node:path';
import { test } from '@playwright/test';
import { demoEmail, enter, expect, login, reseed } from './helpers';

// V5, Fase 2, entrega 5: carrossel de fotos e área Vídeos.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('carrossel: várias fotos passam de lado, com contador e pontos; tocar abre a galeria', async ({ page }) => {
  await enter(page, '/?tipo=trabalho&aba=recentes');
  const carlos = page.getByTestId('post').filter({ hasText: 'Carlos Hidráulica' }).first();
  const car = carlos.getByTestId('carousel');
  await expect(car).toBeVisible();
  await expect(car.getByTestId('carousel-count')).toHaveText('1 de 3');
  await expect(car.locator('.carousel-dots span')).toHaveCount(3);
  // desliza como no celular (rolagem lateral) e o contador acompanha
  await car.locator('.carousel-track').evaluate((el) => el.scrollTo({ left: el.clientWidth, behavior: 'auto' }));
  await expect(car.getByTestId('carousel-count')).toHaveText('2 de 3');
  await expect(car.locator('.carousel-dots span.on')).toHaveCount(1);
  await car.getByRole('button', { name: /Abrir foto 2 de 3/ }).click();
  await expect(page.getByRole('dialog', { name: /Fotos da publicação/ }).getByRole('img')).toHaveAttribute('alt', /Foto 2 de 3/);
});

test('Vídeos: um vídeo por tela, sem som até pedir; Valeu, salvar e o perfil do autor', async ({ browser, page }) => {
  // Carlos publica um vídeo de trabalho
  await page.goto('/entrar?next=%2Fpublicar%3Ftipo%3Dtrabalho');
  await login(page, demoEmail('prestador-carlos'));
  await page.getByTestId('post-video').setInputFiles(path.join(process.cwd(), 'tests/e2e/fixtures/video-curto.mp4'));
  await page.getByLabel(/Conte o que foi feito/).fill('Troca de registro em vídeo.');
  await page.getByRole('button', { name: 'Publicar' }).click();
  await expect(page).toHaveURL(/\/comunidade\//);

  const ctx = await browser.newContext();
  const ana = await ctx.newPage();
  await enter(ana, '/descobrir', 'cliente');
  await ana.getByTestId('descobrir-videos').click();
  await expect(ana).toHaveURL(/\/videos$/);
  const reel = ana.getByTestId('reel').filter({ hasText: 'Troca de registro em vídeo.' });
  await expect(reel).toBeVisible();
  const video = reel.getByTestId('reel-video');
  await expect(video).toHaveAttribute('src', /\.mp4\?token=/);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  await reel.getByTestId('reel-sound').click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
  await reel.getByTestId('reel-like').click();
  await expect(reel.getByTestId('reel-like')).toHaveAttribute('aria-pressed', 'true');
  await reel.getByTestId('reel-save').click();
  await expect(reel.getByRole('status')).toHaveText('Salvo em Favoritos.');
  await expect(reel.getByTestId('reel-zap')).toBeVisible();
  await reel.getByTestId('reel-author').click();
  await expect(ana).toHaveURL(/\/p\//);
  await ctx.close();
});
