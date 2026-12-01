import { test } from '@playwright/test';
import sharp from 'sharp';
import { enter, expect, reseed } from './helpers';

// V5, Fase 4, entrega 12: comunidades aprimoradas.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const png = (color: string) => sharp({ create: { width: 900, height: 600, channels: 3, background: color } }).png().toBuffer();

test('criar grupo de compra e venda com regras, editar capa, quem entra lê as regras e o administrador nomeia moderador', async ({ browser, page }) => {
  await enter(page, '/comunidades/nova', 'cliente');
  const form = page.getByTestId('community-form');
  await form.getByLabel('Nome do grupo').fill('Desapega Vila Planalto');
  await form.getByText('Compra e venda', { exact: true }).click();
  await form.getByLabel('Regras do grupo (opcional)').fill('1. Só desapegos.\n2. Combine a entrega direto com a pessoa.');
  await form.getByRole('button', { name: 'Criar grupo' }).click();
  await expect(page).toHaveURL(/\/comunidades\/desapega-vila-planalto\?ok=/);
  await expect(page.getByTestId('community-header')).toContainText('Compra e venda aberto');

  // editar: capa
  await page.getByTestId('community-edit').click();
  await page.getByTestId('community-cover-input').setInputFiles({ name: 'capa.png', mimeType: 'image/png', buffer: await png('#0f5f73') });
  await expect(page.getByTestId('community-cover-preview')).toBeVisible();
  await page.getByRole('button', { name: 'Salvar grupo' }).click();
  await expect(page.getByTestId('community-msg')).toHaveText('Grupo atualizado.');
  await expect(page.getByTestId('community-cover').locator('img')).toHaveAttribute('src', /profile-photos\/.+\/ccover-/);

  // quem visita: lê as regras antes de entrar, entra, aparece em Membros
  const ctx = await browser.newContext();
  const v = await ctx.newPage();
  await enter(v, '/comunidades/desapega-vila-planalto', 'leitor');
  await v.getByTestId('community-rules-preview').getByText('Leia as regras').click();
  await expect(v.getByTestId('community-rules-preview')).toContainText('Só desapegos');
  await v.getByTestId('community-join').click();
  await expect(v.getByTestId('community-msg')).toHaveText('Você entrou na comunidade.');
  await expect(v.getByTestId('community-edit')).toHaveCount(0);
  await ctx.close();

  await page.goto('/comunidades/desapega-vila-planalto?aba=membros');
  const leo = page.getByTestId('community-person').filter({ hasText: 'Léo Leitor' });
  await leo.getByTestId('community-make-mod').click();
  await expect(page.getByTestId('community-msg')).toHaveText('Agora essa pessoa também modera o grupo.');
  await page.goto('/comunidades/desapega-vila-planalto?aba=membros');
  await expect(page.getByTestId('community-person').filter({ hasText: 'Léo Leitor' }).getByTestId('community-person-role')).toHaveText('Moderação');
});

test('enquete no grupo do bairro: quem participa vota e vê o resultado', async ({ browser, page }) => {
  await enter(page, '/publicar?tipo=dia_a_dia&comunidade=bairro-centro', 'lojista');
  await expect(page.getByTestId('composer-community')).toContainText('Vizinhos do Centro');
  await page.locator('#post-body').fill('Vamos combinar a feira de trocas do bairro.');
  await page.getByTestId('composer-add-poll').click();
  const poll = page.getByTestId('composer-poll');
  await poll.getByLabel('Pergunta').fill('Qual o melhor dia para a feira?');
  await poll.getByPlaceholder('Opção 1').fill('Sábado');
  await poll.getByPlaceholder('Opção 2').fill('Domingo');
  await page.getByRole('button', { name: 'Publicar' }).click();
  await expect(page).toHaveURL(/\/comunidade\/[0-9a-f-]+\?nova=1$/);
  await expect(page.getByTestId('poll')).toContainText('Qual o melhor dia para a feira?');

  const ctx = await browser.newContext();
  const v = await ctx.newPage();
  await enter(v, '/comunidades/bairro-centro', 'leitor');
  const card = v.getByTestId('post').filter({ hasText: 'feira de trocas' });
  await expect(card.getByTestId('poll-meta')).toContainText('vote para ver o resultado');
  await expect(card.getByTestId('poll-pct')).toHaveCount(0);
  await card.getByTestId('poll-option').filter({ hasText: 'Domingo' }).click();
  await expect(card.getByTestId('poll-pct')).toHaveText(['0%', '100%']);
  await expect(card.getByTestId('poll-meta')).toContainText('1 voto');
  await ctx.close();
});
