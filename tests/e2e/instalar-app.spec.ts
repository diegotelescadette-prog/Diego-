import { test } from '@playwright/test';
import { enter, expect } from './helpers';

test('app instalável: manifesto e ícones; botão Instalar usa o convite do navegador', async ({ page, request }) => {
  const m = await request.get('/manifest.webmanifest');
  expect(m.status()).toBe(200);
  const man = await m.json();
  expect(man.display).toBe('standalone');
  expect(man.lang).toBe('pt-BR');
  for (const i of man.icons) expect((await request.get(i.src)).headers()['content-type']).toContain('image/png');
  expect((await request.get('/apple-icon.png')).status()).toBe(200);

  await enter(page, '/conta');
  await page.evaluate(() => {
    const e = Object.assign(new Event('beforeinstallprompt'), {
      prompt: async () => { (window as unknown as { __prompted: boolean }).__prompted = true; },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    (window as unknown as { __bip: Event }).__bip = e;
    window.dispatchEvent(new Event('bip-ready'));
  });
  const box = page.getByTestId('install-app');
  await box.getByTestId('install-btn').click();
  await expect(box).toContainText('App instalado');
  expect(await page.evaluate(() => (window as unknown as { __prompted: boolean }).__prompted)).toBe(true);
});

test('iPhone: a Início explica como adicionar à Tela de Início, e "Agora não" esconde neste aparelho', async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await enter(page, '/');
  const box = page.getByTestId('install-app');
  await expect(box).toContainText('Adicionar à Tela de Início');
  await box.getByRole('button', { name: 'Agora não' }).click();
  await expect(box).toHaveCount(0);
  await page.reload();
  await expect(page.locator('main').first()).toBeVisible();
  await expect(page.getByTestId('install-app')).toHaveCount(0);
});
