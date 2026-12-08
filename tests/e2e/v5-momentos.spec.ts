import { test } from '@playwright/test';
import path from 'node:path';
import sharp from 'sharp';
import { demoEmail, enter, expect, login, reseed } from './helpers';

// V5, Fase 2, entrega 4: Momentos com texto sobre a imagem, quem vê, reagir, responder e quem viu.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const photo = () => sharp({ create: { width: 400, height: 600, channels: 3, background: '#1e7b4a' } }).png().toBuffer();

test('momento só para conexões: a conexão vê, reage e responde; a autora vê quem viu', async ({ browser, page }) => {
  await enter(page, '/momentos/novo', 'cliente');
  await page.getByTestId('story-photo').setInputFiles([{ name: 'm.png', mimeType: 'image/png', buffer: await photo() }]);
  await page.getByLabel('Texto sobre a imagem (opcional)').fill('Bom dia, Campo Grande!');
  await page.getByRole('radio', { name: 'Fundo escuro' }).click();
  await expect(page.getByTestId('story-overlay-preview')).toHaveClass(/ov-escuro/);
  await page.getByLabel('Quem vê').selectOption('conexoes');
  await page.getByRole('button', { name: 'Publicar momento' }).click();
  await expect(page.getByTestId('story-overlay')).toHaveText('Bom dia, Campo Grande!');
  await expect(page.getByTestId('story-audience')).toHaveText('Só conexões');
  await expect(page.getByTestId('story-reply')).toHaveCount(0);

  // Carlos é conexão da Ana: vê, reage e responde
  const ctx = await browser.newContext();
  const carlos = await ctx.newPage();
  await carlos.goto('/entrar');
  await login(carlos, demoEmail('prestador-carlos'));
  await expect(carlos).not.toHaveURL(/entrar/);
  await carlos.goto('/');
  await carlos.getByTestId('story-author').filter({ hasText: 'Ana' }).click();
  await expect(carlos.getByTestId('story-overlay')).toHaveText('Bom dia, Campo Grande!');
  await carlos.getByTestId('story-react-inspirou').click();
  await expect(carlos.getByTestId('story-react-inspirou')).toHaveAttribute('aria-pressed', 'true');
  await carlos.getByLabel(/Responder a Ana/).fill('Que vista bonita!');
  await carlos.getByRole('button', { name: 'Enviar' }).click();
  await expect(carlos.getByRole('status')).toHaveText('Resposta enviada por mensagem.');
  await ctx.close();

  // quem não é conexão não vê o momento na faixa
  const ctx2 = await browser.newContext();
  const leitor = await ctx2.newPage();
  await enter(leitor, '/', 'leitor');
  // (sem nenhum Momento que ele possa ver, a faixa nem aparece na Início)
  await expect(leitor.getByTestId('story-author').filter({ hasText: 'Ana' })).toHaveCount(0);
  await ctx2.close();

  // a Ana vê quem viu, a reação, o aviso e a resposta na conversa
  await page.reload();
  await page.getByTestId('story-views').click();
  const list = page.getByTestId('story-viewers');
  await expect(list).toContainText('Carlos');
  await expect(list).toContainText('Inspirou');
  await page.goto('/notificacoes');
  await expect(page.getByTestId('notifications')).toContainText('reagiu com “Inspirou” ao seu momento');
  await page.goto('/mensagens');
  await expect(page.locator('main')).toContainText('Respondeu ao seu momento');
});

test('vídeo do momento começa sem som e tem botão para ativar', async ({ page }) => {
  await enter(page, '/momentos/novo', 'cliente');
  await expect(page.getByLabel('Quem vê')).toHaveValue('publico');
  await page.getByTestId('story-video').setInputFiles(path.join(process.cwd(), 'tests/e2e/fixtures/video-curto.mp4'));
  await page.getByRole('button', { name: 'Publicar momento' }).click();
  await expect(page.getByTestId('story-viewer')).toBeVisible();
  const video = page.getByTestId('story-video-el');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  await page.getByTestId('story-sound').click();
  await expect(page.getByTestId('story-sound')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
});
