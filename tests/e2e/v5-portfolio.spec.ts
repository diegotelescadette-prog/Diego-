import { test } from '@playwright/test';
import sharp from 'sharp';
import { admin, demoEmail, enter, expect, login, reseed } from './helpers';

// V5, Fase 3, entrega 9: portfólio de trabalhos (galeria, data do trabalho e escolha com estrela).
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const png = (color: string) => sharp({ create: { width: 300, height: 200, channels: 3, background: color } }).png().toBuffer();
const idOf = async (local: string) => (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === demoEmail(local))!.id;

test('prestador publica trabalho com data, escolhe o portfólio com estrela e quem visita vê só os escolhidos', async ({ browser, page }) => {
  const carlos = await idOf('prestador-carlos');

  // publica um trabalho novo, com a data em que foi feito
  await page.goto('/entrar?next=%2Fpublicar%3Ftipo%3Dtrabalho');
  await login(page, demoEmail('prestador-carlos'));
  await page.getByLabel(/Conte o que foi feito/).fill('Desentupimento de pia na cozinha, Vila Planalto.');
  await page.getByTestId('post-photos').setInputFiles([{ name: 'pia.png', mimeType: 'image/png', buffer: await png('#0f5f73') }]);
  await page.getByTestId('p-done').fill('2026-03-15');
  await page.getByRole('button', { name: 'Publicar' }).click();
  await expect(page).toHaveURL(/\/comunidade\/[0-9a-f-]+\?nova=1$/);
  const novo = page.url().match(/comunidade\/([0-9a-f-]+)/)![1];
  const { data: row } = await admin.from('posts').select('done_on').eq('id', novo).single();
  expect(row!.done_on).toBe('2026-03-15');

  // sem escolha: aparecem todos os trabalhos
  await page.goto(`/pessoa/${carlos}?aba=portfolio`);
  const items = page.getByTestId('portfolio-item');
  await expect(items).toHaveCount(2);
  await expect(page.getByTestId('portfolio-tip')).toContainText('Enquanto não escolher');
  await expect(page.getByTestId('portfolio-antes-depois')).toHaveCount(1);
  const novoTile = items.filter({ has: page.locator(`a[href="/comunidade/${novo}"]`) });
  await expect(novoTile.getByTestId('portfolio-date')).toHaveText('Feito em mar 2026');

  // escolhe só o trabalho com antes e depois
  const ba = items.filter({ has: page.getByTestId('portfolio-antes-depois') });
  await ba.getByTestId('portfolio-pin').click();
  await expect(ba.getByTestId('portfolio-pin')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('portfolio-tip')).toContainText('só os trabalhos com estrela');
  await expect.poll(async () => (await admin.from('portfolio_pins').select('post_id').eq('owner_id', carlos)).data?.length).toBe(1);
  await page.reload();
  await expect(page.getByTestId('portfolio-item')).toHaveCount(2); // a dona continua vendo todos
  await expect(page.locator('[data-testid="portfolio-item"][data-pinned="true"]')).toHaveCount(1);

  // quem visita vê só o escolhido, no perfil de pessoa e no de prestador
  const ctx = await browser.newContext();
  const v = await ctx.newPage();
  await enter(v, `/pessoa/${carlos}?aba=portfolio`, 'leitor');
  await expect(v.getByTestId('portfolio-item')).toHaveCount(1);
  await expect(v.getByTestId('portfolio-antes-depois')).toBeVisible();
  await expect(v.getByTestId('portfolio-pin')).toHaveCount(0);
  await expect(v.getByTestId('portfolio-tip')).toHaveCount(0);
  const { data: prov } = await admin.from('provider_profiles').select('slug').eq('id', carlos).single();
  await v.goto(`/p/${prov!.slug}?aba=portfolio`);
  await expect(v.getByTestId('portfolio-item')).toHaveCount(1);
  await ctx.close();

  // tira a estrela: volta a mostrar todos
  await page.getByTestId('portfolio-pin').first().click();
  await expect.poll(async () => (await admin.from('portfolio_pins').select('post_id').eq('owner_id', carlos)).data?.length).toBe(0);
});

test('a data do trabalho não pode ser no futuro e só aparece em trabalhos', async ({ page }) => {
  await page.goto('/entrar?next=%2Fpublicar%3Ftipo%3Dtrabalho');
  await login(page, demoEmail('prestador-carlos'));
  const max = await page.getByTestId('p-done').getAttribute('max');
  expect(max).toBe(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Campo_Grande' }));
  await page.goto('/publicar?tipo=pedido');
  await expect(page.getByTestId('p-done')).toHaveCount(0);
});
