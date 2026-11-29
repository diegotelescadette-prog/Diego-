import { test } from '@playwright/test';
import sharp from 'sharp';
import { admin, enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const photo = async (color: string) => ({
  name: `foto-${color.slice(1)}.png`, mimeType: 'image/png',
  buffer: await sharp({ create: { width: 900, height: 900, channels: 3, background: color } }).png().toBuffer(),
});

test('vitrine com filtros e selo da loja conferida', async ({ page }) => {
  await enter(page, '/comercio');
  await expect(page.getByTestId('commerce-total')).toHaveText('5 produtos');
  await expect(page.getByTestId('product-card')).toHaveCount(5);
  await page.getByLabel('Categoria').selectOption('construcao');
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(page.getByTestId('product-card')).toHaveCount(1);
  const card = page.getByTestId('product-card').first();
  await expect(card).toContainText('Argamassa');
  await expect(card).toContainText('R$ 28,90');
  await expect(card.getByTestId('verified')).toHaveText('Loja verificada');
  await page.goto('/comercio?q=nada-assim');
  await expect(page.getByTestId('commerce-empty')).toBeVisible();
});

test('abre a loja, anuncia com fotos e publica a novidade na comunidade', async ({ page }) => {
  await enter(page, '/criar', 'cliente');
  await page.getByTestId('criar-produto').click();
  // sem loja, vai criar a loja primeiro
  await expect(page).toHaveURL(/\/minha-loja$/);
  await page.getByLabel('Nome da loja').fill('Brechó da Ana');
  await page.getByLabel('Categoria').selectOption('usados');
  await page.getByLabel('Faço entrega').check();
  await page.getByRole('button', { name: 'Criar minha loja' }).click();
  await expect(page.getByTestId('my-shop')).toContainText('Brechó da Ana');

  await page.getByRole('link', { name: 'Anunciar produto' }).click();
  await expect(page).toHaveURL(/\/minha-loja\/produto\/novo/);
  await page.getByTestId('product-photos').setInputFiles([await photo('#8a5a44'), await photo('#3c6e71')]);
  await expect(page.getByRole('img', { name: 'Foto 2' })).toBeVisible();
  await page.getByLabel('Título').fill('Jaqueta jeans tamanho M');
  await page.getByLabel('Preço em reais').fill('60');
  await page.getByLabel('Categoria').selectOption('moda');
  await page.getByLabel('Usado').check();
  await page.getByLabel('Descrição').fill('Pouco usada, sem manchas.');
  // item proibido é barrado com o motivo
  await page.getByLabel('Título').fill('Jaqueta réplica de marca');
  await page.getByRole('button', { name: 'Publicar anúncio' }).click();
  await expect(page.getByTestId('product-error')).toContainText('produto pirata');
  await page.getByLabel('Título').fill('Jaqueta jeans tamanho M');
  await page.getByRole('button', { name: 'Publicar anúncio' }).click();
  await expect(page).toHaveURL(/\/minha-loja\/produto\/[0-9a-f-]{36}/);

  await page.getByTestId('share-product').click();
  await expect(page).toHaveURL(/\/comunidade\/[0-9a-f-]{36}/);
  const card = page.getByTestId('post-product');
  await expect(card).toContainText('Jaqueta jeans tamanho M');
  await expect(card).toContainText('R$ 60');
  await card.click();
  await expect(page).toHaveURL(/\/comercio\/produto\//);
  await expect(page.getByTestId('product-price')).toHaveText('R$ 60');
  await expect(page.getByTestId('product-photos').getByRole('img')).toHaveCount(2);
});

test('interesse: o WhatsApp só aparece depois que a loja aceita', async ({ page, browser }) => {
  const bolo = (await admin.from('products').select('id').eq('title', 'Bolo de pote de ninho com morango').single()).data!.id;
  await enter(page, `/comercio/produto/${bolo}`);
  await expect(page.getByTestId('seller-contact')).toHaveCount(0);
  await expect(page.locator('a[href*="wa.me"]')).toHaveCount(0);
  await page.getByTestId('cta-interesse').click();
  await expect(page.getByTestId('product-msg')).toContainText('Avisamos a loja');
  await expect(page.getByTestId('interest-status')).toContainText('Aguardando a loja aceitar');

  const s = await (await browser.newContext()).newPage();
  await enter(s, '/notificacoes', 'lojista');
  await s.getByRole('link', { name: /tem interesse em “Bolo de pote/ }).click();
  await expect(s).toHaveURL(new RegExp(`/minha-loja/produto/${bolo}`));
  const person = s.getByTestId('interested-person').filter({ hasText: 'Léo Leitor (demo)' });
  await expect(person.getByTestId('buyer-whatsapp')).toHaveCount(0);
  await person.getByRole('button', { name: 'Aceitar' }).click();
  await expect(person.getByTestId('buyer-whatsapp')).toHaveAttribute('href', /^https:\/\/wa\.me\/55\d+/);

  await page.reload();
  const contact = page.getByTestId('seller-contact');
  await expect(contact).toContainText('A loja aceitou');
  const href = await contact.getByRole('link', { name: /no WhatsApp/ }).getAttribute('href');
  expect(href).toMatch(/^https:\/\/wa\.me\/55\d+\?text=/);
  expect(decodeURIComponent(href!)).toContain('Bolo de pote de ninho com morango');
});

test('denúncia vai para a aba Comércio do admin e o produto sai do ar', async ({ page, browser }) => {
  const furadeira = (await admin.from('products').select('id').eq('title', 'Furadeira de impacto 650 W').single()).data!.id;
  await enter(page, `/comercio/produto/${furadeira}`, 'cliente');
  await page.getByText('Denunciar anúncio').click();
  await page.getByLabel(/Parece golpe/).check();
  await page.getByRole('button', { name: 'Enviar denúncia' }).click();
  await expect(page.getByTestId('product-msg')).toContainText('Denúncia enviada');

  const a = await (await browser.newContext()).newPage();
  await enter(a, '/admin?aba=comercio', 'admin');
  const r = a.getByTestId('denuncia-produto').filter({ hasText: 'Furadeira' });
  await expect(r).toContainText('1 denúncia · Parece golpe ou pede pagamento adiantado');
  await r.getByLabel(/Motivo/).fill('Pedia sinal adiantado');
  await r.getByRole('button', { name: 'Tirar produto do ar' }).click();
  await expect(a.getByRole('status')).toHaveText('Produto tirado do ar');
  await expect(a.getByTestId('denuncia-produto')).toHaveCount(0);
  await a.getByLabel('Produtos novos por dia').fill('5');
  await a.getByRole('button', { name: 'Salvar limites' }).click();
  await expect(a.getByRole('status')).toHaveText('Limites do Comércio salvos');

  await page.goto(`/comercio/produto/${furadeira}`);
  await expect(page.getByTestId('product-unavailable')).toBeVisible();
});
