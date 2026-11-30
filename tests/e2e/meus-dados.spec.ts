import { test } from '@playwright/test';
import { enter, expect } from './helpers';

test('Minha conta: baixar meus dados gera um arquivo com a própria conta', async ({ page }) => {
  await enter(page, '/conta', 'cliente');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('meus-dados').click()]);
  expect(dl.suggestedFilename()).toMatch(/^meus-dados-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(await (await import('node:fs/promises')).readFile((await dl.path())!, 'utf8'));
  expect(data.conta.email).toBe('cliente@demo.resolveaqui.test');
  expect(data.cadastro).toHaveLength(1);
});
