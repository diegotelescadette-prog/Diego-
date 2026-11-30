import { test } from '@playwright/test';
import sharp from 'sharp';
import { admin, demoEmail, enter, expect, login, reseed } from './helpers';

// V5, Fase 2, entrega 6: Destaques no perfil.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const photo = () => sharp({ create: { width: 400, height: 600, channels: 3, background: '#b84a0e' } }).png().toBuffer();

test('guardar um momento nos Destaques: fica no perfil depois das 24 horas e a dona pode tirar', async ({ browser, page }) => {
  await enter(page, '/momentos/novo', 'cliente');
  await page.getByTestId('story-photo').setInputFiles([{ name: 'm.png', mimeType: 'image/png', buffer: await photo() }]);
  await page.getByLabel('Legenda (opcional)').fill('Horta da varanda');
  await page.getByRole('button', { name: 'Publicar momento' }).click();
  await expect(page.getByTestId('story-viewer')).toContainText('Horta da varanda');
  await page.getByRole('button', { name: 'Mais opções', exact: true }).click();
  await page.getByLabel('Nome do novo destaque').fill('Casa');
  await page.getByTestId('highlight-save').click();
  await expect(page.getByRole('status')).toHaveText('Guardado nos Destaques.');

  // passa das 24 horas
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const ana = users.users.find((u) => u.email === demoEmail('cliente'))!.id;
  await admin.from('stories').update({ expires_at: new Date(Date.now() - 3600_000).toISOString() }).eq('author_id', ana);

  const ctx = await browser.newContext();
  const carlos = await ctx.newPage();
  await carlos.goto('/entrar');
  await login(carlos, demoEmail('prestador-carlos'));
  await expect(carlos).not.toHaveURL(/entrar/);
  await carlos.goto(`/pessoa/${ana}`);
  await expect(carlos.getByTestId('story-author')).toHaveCount(0);
  await carlos.getByTestId('highlights').getByRole('link', { name: /Casa/ }).click();
  await expect(carlos.getByTestId('highlight-title')).toHaveText('Destaque: Casa');
  await expect(carlos.getByTestId('story-viewer')).toContainText('Horta da varanda');
  await expect(carlos.getByTestId('story-reply')).toHaveCount(0);
  await ctx.close();

  await page.goto(`/pessoa/${ana}`);
  await page.getByTestId('highlight').first().click();
  await expect(page.getByTestId('highlight-title')).toHaveText('Destaque: Casa');
  await page.getByRole('button', { name: 'Mais opções', exact: true }).click();
  await page.getByTestId('highlight-remove').click();
  await expect(page).toHaveURL(new RegExp(`/pessoa/${ana}$`));
  await expect(page.getByTestId('highlights')).toHaveCount(0);
});
