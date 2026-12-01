import { test } from '@playwright/test';
import sharp from 'sharp';
import { admin, captureWhatsApp, demoEmail, enter, expect, reseed } from './helpers';

// V5, Fase 4, entrega 10: página da empresa (capa, abas, seguidores, Mensagem e WhatsApp protegido).
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const png = (color: string) => sharp({ create: { width: 900, height: 600, channels: 3, background: color } }).png().toBuffer();
const SLUG = 'doces-da-bia-demo';

test('a dona monta a página e quem visita segue, lê o Sobre e chama no WhatsApp sem ver o número', async ({ browser, page }) => {
  // a dona: capa, apresentação completa e endereço
  await enter(page, '/minha-loja?editar=1', 'lojista');
  const form = page.getByTestId('shop-form');
  await form.getByTestId('shop-cover-input').setInputFiles({ name: 'capa.png', mimeType: 'image/png', buffer: await png('#c2410c') });
  await expect(form.getByTestId('shop-cover-preview')).toBeVisible();
  await form.getByLabel('Endereço comercial (opcional)').fill('Rua 14 de Julho, 1500, Centro');
  await form.getByRole('button', { name: 'Salvar loja' }).click();
  await expect(page).toHaveURL(/\/minha-loja\?ok=loja/);
  const { data: shop } = await admin.from('shops').select('cover_path, address_public').eq('slug', SLUG).single();
  expect(shop!.cover_path).toMatch(/\/shopcover-.+\.webp$/);
  expect(shop!.address_public).toBe('Rua 14 de Julho, 1500, Centro');
  await page.goto(`/comercio/loja/${SLUG}`);
  await expect(page.getByTestId('shop-edit')).toBeVisible();
  await expect(page.getByTestId('shop-follow')).toHaveCount(0);

  // quem visita
  const ctx = await browser.newContext();
  const v = await ctx.newPage();
  const wa = await captureWhatsApp(v);
  await enter(v, `/comercio/loja/${SLUG}`, 'cliente');
  await expect(v.getByTestId('shop-cover').locator('img')).toHaveAttribute('src', /\/object\/sign\/product-media\//);
  await expect(v.getByTestId('shop-followers')).toHaveText('1 seguidor');
  await expect(v.getByTestId('shop-products')).toBeVisible();
  const html = await v.content();
  const { data: acct } = await admin.from('member_accounts').select('phone').eq('user_id', (await admin.from('shops').select('owner_id').eq('slug', SLUG).single()).data!.owner_id).single();
  expect(html).not.toContain(acct!.phone); // o número nunca vai na página

  // seguir e deixar de seguir
  await v.getByTestId('shop-follow').click();
  await expect(v.getByTestId('shop-follow')).toHaveText('Seguindo');
  await expect(v.getByTestId('shop-followers')).toHaveText('2 seguidores');
  await v.getByTestId('shop-follow').click();
  await expect(v.getByTestId('shop-follow')).toHaveText('Seguir');
  await expect(v.getByTestId('shop-followers')).toHaveText('1 seguidor');

  // Sobre
  await v.getByTestId('shop-tabs').getByRole('link', { name: 'Sobre' }).click();
  await expect(v.getByTestId('shop-about')).toContainText('receita de família');
  await expect(v.getByTestId('shop-address')).toHaveText('Rua 14 de Julho, 1500, Centro');

  // WhatsApp protegido: o número só aparece no link aberto pelo clique
  await v.getByTestId('shop-whatsapp').click();
  await expect.poll(() => wa.length).toBe(1);
  expect(wa[0]).toContain(`wa.me/55${acct!.phone}`);

  // Mensagem abre a conversa com a loja
  await v.goto(`/comercio/loja/${SLUG}`);
  await v.getByTestId('shop-message').click();
  await expect(v).toHaveURL(/\/mensagens\/[0-9a-f-]+$/);
  await ctx.close();
});

test('loja sem WhatsApp aberto não mostra o botão', async ({ page }) => {
  await enter(page, '/comercio/loja/casa-e-obra-demo', 'cliente');
  await expect(page.getByTestId('shop-follow')).toBeVisible();
  await expect(page.getByTestId('shop-whatsapp')).toHaveCount(0);
});
