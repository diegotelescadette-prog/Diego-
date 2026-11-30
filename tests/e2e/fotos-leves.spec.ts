import { test } from '@playwright/test';
import sharp from 'sharp';
import { enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.afterAll(async () => { await reseed(); });

/** Foto grande "de celular": 4000x3000 com ruído, vários MB. */
async function bigPhoto() {
  const w = 4000, h = 3000;
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + (i >> 9) * 104729) & 255;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

test('foto grande é reduzida no celular antes de enviar e chega processada', async ({ page }) => {
  const buffer = await bigPhoto();
  expect(buffer.length).toBeGreaterThan(2_000_000);
  await enter(page, '/painel/servicos', 'prestador-pantanal');
  const reqP = page.waitForRequest((r) => r.url().endsWith('/api/upload') && r.method() === 'POST');
  const resP = page.waitForResponse((r) => r.url().endsWith('/api/upload'));
  await page.locator('input[type=file][aria-labelledby="work-label"]').setInputFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer });
  const req = await reqP;
  expect((await resP).status()).toBe(200);
  expect((await req.sizes()).requestBodySize).toBeLessThan(buffer.length / 2);
  await expect(page.getByRole('img', { name: 'Foto de trabalho' }).last()).toBeVisible();
});
