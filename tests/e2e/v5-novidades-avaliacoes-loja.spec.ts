import { test } from '@playwright/test';
import { admin, demoEmail, enter, expect, reseed } from './helpers';

// V5, Fase 4, entrega 11: novidades da loja no feed de quem segue e avaliações da loja.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const SLUG = 'doces-da-bia-demo';
const idOf = async (local: string) => (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === demoEmail(local))!.id;

test('a loja publica uma novidade: aparece com o nome da loja, no Seguindo de quem segue e na aba Publicações', async ({ browser, page }) => {
  await enter(page, `/comercio/loja/${SLUG}`, 'lojista');
  await page.getByTestId('shop-post').click();
  await expect(page.getByTestId('composer-shop')).toContainText('Doces da Bia (demo)');
  await expect(page.getByTestId('composer-audience')).toHaveCount(0);
  await page.locator('#post-body').fill('Brigadeiro gourmet de pistache chegou! Encomendas pelo Próximo.');
  await page.getByRole('button', { name: 'Publicar' }).click();
  await expect(page).toHaveURL(/\/comunidade\/[0-9a-f-]+\?nova=1$/);
  await expect(page.getByTestId('post').getByTestId('post-shop')).toHaveText('Doces da Bia (demo)');
  await expect(page.getByTestId('post')).toContainText('Novidade da loja');

  // o leitor segue a loja (e não é conexão da dona): vê no Seguindo
  const ctx = await browser.newContext();
  const v = await ctx.newPage();
  await enter(v, '/?aba=seguindo', 'leitor');
  const novidade = v.getByTestId('post').filter({ hasText: 'pistache' });
  await expect(novidade.getByTestId('post-shop')).toHaveText('Doces da Bia (demo)');
  await novidade.getByTestId('post-shop').click();
  await expect(v).toHaveURL(new RegExp(`/comercio/loja/${SLUG}$`));
  await v.getByTestId('shop-tabs').getByRole('link', { name: 'Publicações' }).click();
  await expect(v.getByTestId('shop-posts').getByTestId('post').filter({ hasText: 'pistache' })).toBeVisible();
  await ctx.close();
});

test('avaliação com estrelas: quem visita avalia, a dona recebe o aviso e responde', async ({ browser, page }) => {
  await admin.from('member_accounts').update({ created_at: new Date(Date.now() - 30 * 864e5).toISOString() }).eq('user_id', await idOf('leitor'));
  await enter(page, `/comercio/loja/${SLUG}?aba=avaliacoes`, 'leitor');
  // a avaliação de demonstração já aparece, identificada
  await expect(page.getByTestId('shop-rating')).toContainText('1 avaliação');
  const form = page.getByTestId('review-form');
  await form.getByRole('radio', { name: '4 estrelas' }).click();
  await form.getByLabel('Comentário (opcional)').fill('Brigadeiro muito bom, entrega no horário.');
  await form.getByRole('button', { name: 'Publicar avaliação' }).click();
  await expect(page.getByTestId('shop-rating')).toContainText('2 avaliações');
  await expect(page.getByTestId('shop-rating')).toContainText('4,5');
  await expect(page.getByTestId('review-form')).toHaveCount(0);
  const mine = page.getByTestId('review-item').first();
  await expect(mine.getByTestId('review-body')).toContainText('Brigadeiro muito bom');

  // a dona: aviso, resposta
  const ctx = await browser.newContext();
  const dona = await ctx.newPage();
  await enter(dona, '/notificacoes', 'lojista');
  await dona.getByText('avaliou a sua loja').first().click();
  await expect(dona).toHaveURL(new RegExp(`/comercio/loja/${SLUG}\\?aba=avaliacoes`));
  await expect(dona.getByTestId('review-form')).toHaveCount(0);
  const item = dona.getByTestId('review-item').filter({ hasText: 'Brigadeiro muito bom' });
  await item.getByTestId('review-reply-open').click();
  await item.getByLabel('Sua resposta').fill('Obrigada, volte sempre!');
  await item.getByRole('button', { name: 'Responder' }).click();
  await expect(dona.getByTestId('review-item').filter({ hasText: 'Brigadeiro muito bom' }).getByTestId('review-reply')).toContainText('volte sempre');
  await ctx.close();

  await page.reload();
  await expect(page.getByTestId('review-item').first().getByTestId('review-reply')).toContainText('volte sempre');
  // quem visita denuncia a avaliação de outra pessoa
  const outra = page.getByTestId('review-item').filter({ hasText: 'Bolo chegou no horário' });
  await outra.getByTestId('review-report').click();
  await outra.getByTestId('review-report-spam').click();
  await expect(outra.getByTestId('review-report-msg')).toContainText('Denúncia enviada');
});
