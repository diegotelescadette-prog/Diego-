import { test } from '@playwright/test';
import { enter, expect, reseed } from './helpers';

// Microfone de teste do Chromium: grava um tom sem pedir permissão.
test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }, permissions: ['microphone'] });
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('áudio na conversa: gravar, ouvir antes, enviar e a outra pessoa recebe', async ({ page, browser }) => {
  await enter(page, '/conexoes', 'candidata');
  await page.goto('/conexoes');
  await page.getByRole('link', { name: /Pessoa contratante/ }).first().click();
  await page.getByTestId('btn-mensagem').click();
  await expect(page).toHaveURL(/\/mensagens\/[0-9a-f-]{36}$/);
  await page.getByTestId('chat-audio').click();
  await expect(page.getByTestId('chat-attach')).toContainText('Gravando');
  await page.waitForTimeout(2200);
  await page.getByTestId('chat-audio-stop').click();
  await expect(page.getByTestId('chat-attach').locator('audio')).toBeAttached();
  await page.getByTestId('send').click();
  await expect(page.getByTestId('message').last().getByTestId('message-audio')).toBeAttached();
  await expect(page.getByTestId('message').last()).toContainText(/0:0[1-3]/);

  const o = await (await browser.newContext()).newPage();
  await enter(o, '/mensagens', 'contratante');
  const row = o.getByTestId('inbox-row').filter({ hasText: 'Joana' });
  await expect(row).toContainText('Áudio');
  await row.click();
  await expect(o.getByTestId('message').last().getByTestId('message-audio')).toHaveAttribute('src', /message-media/);
});
