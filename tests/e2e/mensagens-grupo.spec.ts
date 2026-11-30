import { test } from '@playwright/test';
import sharp from 'sharp';
import { enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const photo = async () => ({
  name: 'quintal.png', mimeType: 'image/png',
  buffer: await sharp({ create: { width: 320, height: 240, channels: 3, background: '#3c6e71' } }).png().toBuffer(),
});

test('grupo com conexões: criar, mandar foto com legenda, a outra pessoa vê e quem criou tira alguém', async ({ page, browser }, info) => {
  const title = `Vizinhos ${info.project.name}`;
  await enter(page, '/mensagens', 'candidata');
  await page.getByTestId('new-group').click();
  const form = page.getByTestId('group-form');
  await form.getByLabel('Nome do grupo').fill(title);
  await form.getByLabel(/Pessoa contratante/).check();
  await form.getByLabel(/Bia Lojista/).check();
  await form.getByRole('button', { name: 'Criar grupo' }).click();
  await expect(page).toHaveURL(/\/mensagens\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('chat-title')).toHaveText(title);
  await expect(page.getByTestId('message-system').first()).toContainText('criou o grupo');

  await page.getByTestId('chat-photo-input').setInputFiles(await photo());
  await expect(page.getByTestId('chat-attach').getByRole('img')).toBeVisible();
  await page.getByLabel('Mensagem').fill('Olha como ficou o quintal');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('message').last().getByTestId('message-photo')).toBeVisible();
  await expect(page.getByTestId('message').last()).toContainText('Olha como ficou o quintal');

  const o = await (await browser.newContext()).newPage();
  await enter(o, '/mensagens', 'contratante');
  const row = o.getByTestId('inbox-row').filter({ hasText: title });
  await expect(row).toContainText('grupo de 3');
  await expect(row).toContainText('Olha como ficou o quintal');
  await row.click();
  await expect(o.getByTestId('message').last().getByTestId('message-photo')).toBeVisible();
  await expect(o.getByTestId('message').last()).toContainText('Joana Exemplo (demo)');

  await page.getByTestId('group-info').locator('summary').click();
  await page.getByTestId('group-member').filter({ hasText: 'Pessoa contratante' }).getByRole('button', { name: 'Tirar' }).click();
  await expect(page.getByTestId('group-msg')).toHaveText('Pessoa retirada do grupo.');
  await o.goto('/mensagens');
  await expect(o.getByTestId('inbox-row').filter({ hasText: title })).toHaveCount(0);
});
