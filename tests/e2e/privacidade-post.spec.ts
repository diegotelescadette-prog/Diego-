import { test } from '@playwright/test';
import { enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('publicação "Só conexões": a conexão vê, quem não é conexão não vê', async ({ page, browser }, info) => {
  const text = `Consegui o emprego novo, obrigada a todos! ${info.project.name}`;
  await enter(page, '/publicar?tipo=dia_a_dia', 'candidata');
  await page.locator('#post-body').fill(text);
  const who = page.getByTestId('composer-audience');
  await expect(who.getByLabel(/Público/)).toBeChecked();
  await who.getByLabel(/Só conexões/).check();
  await page.getByRole('button', { name: 'Publicar' }).click();
  await expect(page).toHaveURL(/\/comunidade\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('post-audience').first()).toHaveText('Só conexões');
  const url = new URL(page.url()).pathname;

  const c = await (await browser.newContext()).newPage();
  await enter(c, url, 'contratante');
  await expect(c.getByText(text)).toBeVisible();

  const o = await (await browser.newContext()).newPage();
  await enter(o, url, 'cliente');
  await expect(o.getByText(text)).toHaveCount(0);
  await o.goto('/comunidade');
  await expect(o.getByText(text)).toHaveCount(0);
});
