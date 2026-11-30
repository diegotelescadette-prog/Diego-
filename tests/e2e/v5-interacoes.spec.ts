import { test } from '@playwright/test';
import { admin, demoEmail, enter, expect, reseed } from './helpers';

// V5, Fase 1, entrega 3: compartilhar dentro do Próximo e curtir comentário.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

async function userId(role: string) {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  return data.users.find((u) => u.email === demoEmail(role))!.id;
}

test('compartilhar no Próximo: aparece no feed com o original e a contagem', async ({ page }) => {
  const ana = await userId('cliente');
  const { data: orig } = await admin.from('posts').insert({ author_id: ana, kind: 'dia_a_dia', body: 'Pôr do sol lindo no Parque das Nações hoje.' }).select('id').single();
  await enter(page, '/?aba=recentes', 'leitor');
  const card = page.locator(`[data-post-id="${orig!.id}"]`);
  await card.getByTestId('share-open').click();
  await card.getByTestId('share-text').fill('Que foto bonita!');
  await card.getByTestId('share-here').click();
  await expect(card.getByRole('status')).toHaveText('Compartilhado no seu feed.');
  await expect(card.getByTestId('share-count')).toHaveText('1 compartilhamento');
  await page.reload();
  const share = page.getByTestId('post').filter({ has: page.getByTestId('shared-post') }).first();
  await expect(share).toContainText('compartilhou');
  await expect(share).toContainText('Que foto bonita!');
  await expect(share.getByTestId('shared-post')).toContainText('Pôr do sol lindo no Parque das Nações hoje.');
  // compartilhar de novo avisa que já foi
  await page.locator(`[data-post-id="${orig!.id}"]`).getByTestId('share-open').click();
  await page.locator(`[data-post-id="${orig!.id}"]`).getByTestId('share-here').click();
  await expect(page.locator(`[data-post-id="${orig!.id}"]`).getByRole('status')).toHaveText('Você já compartilhou esta publicação.');
  // o original sai do ar: o compartilhamento avisa, sem mostrar o conteúdo
  await admin.from('posts').update({ audience: 'conexoes' }).eq('id', orig!.id);
  await page.reload();
  const after = page.getByTestId('post').filter({ hasText: 'Que foto bonita!' }).first();
  await expect(after.getByTestId('shared-unavailable')).toBeVisible();
  await expect(after).not.toContainText('Pôr do sol lindo');
});

test('publicação só para conexões oferece apenas o link', async ({ page }) => {
  const joana = await userId('candidata');
  const { data: p } = await admin.from('posts').insert({ author_id: joana, kind: 'dia_a_dia', body: 'Recado só para as conexões.', audience: 'conexoes' }).select('id').single();
  await enter(page, `/comunidade/${p!.id}`, 'contratante');
  await page.getByTestId('share-open').click();
  await expect(page.getByTestId('share-only-link')).toBeVisible();
  await expect(page.getByTestId('share-here')).toHaveCount(0);
  await expect(page.getByTestId('share-link')).toBeVisible();
});

test('curtir comentário: conta, fica marcado e tira', async ({ page }) => {
  const ana = await userId('cliente');
  const { data: post } = await admin.from('posts').insert({ author_id: ana, kind: 'dia_a_dia', body: 'Alguém indica uma padaria boa no Centro?' }).select('id').single();
  await admin.from('post_comments').insert({ post_id: post!.id, author_id: ana, body: 'Comentário para curtir.' });
  await enter(page, `/comunidade/${post!.id}`, 'leitor');
  const c = page.getByTestId('comment').filter({ hasText: 'Comentário para curtir.' });
  await c.getByTestId('comment-like').click();
  await expect(c.getByTestId('comment-like')).toHaveAttribute('aria-pressed', 'true');
  await expect(c.getByTestId('comment-likes')).toHaveText('♥ 1');
  await page.waitForTimeout(500);
  await page.reload();
  await expect(c.getByTestId('comment-likes')).toHaveText('♥ 1');
  await c.getByTestId('comment-like').click();
  await expect(c.getByTestId('comment-likes')).toHaveCount(0);
});
