import { test } from '@playwright/test';
import { admin, demoEmail, enter, expect, login, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('prestador marca o cliente pelo link; o cliente confirma, avalia e a avaliação aparece no post', async ({ page, browser }) => {
  const carlos = (await admin.from('provider_profiles').select('id').eq('slug', 'carlos-demo').single()).data!.id;
  const post = (await admin.from('posts').select('id').eq('author_id', carlos).eq('kind', 'trabalho').limit(1).single()).data!.id;

  await page.goto(`/entrar?next=${encodeURIComponent(`/comunidade/${post}`)}`);
  await login(page, demoEmail('prestador-carlos'));
  await page.getByTestId('tag-client').click();
  await expect(page).toHaveURL(new RegExp(`/comunidade/${post}/marcar`));
  await expect(page.getByRole('heading', { name: 'Marcar o cliente' })).toBeVisible();
  await page.getByTestId('make-link').click();
  await expect(page.getByTestId('tag-msg')).toContainText('Link criado');
  const link = await page.getByTestId('invite-link').inputValue();
  expect(link).toMatch(/\/avaliar\/[0-9a-f]{32}$/);
  await expect(page.getByRole('link', { name: 'Mandar pelo WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=/);
  await page.goto(`/comunidade/${post}`);
  await expect(page.getByTestId('tag-client')).toHaveText('Aguardando o cliente avaliar');

  // o cliente abre o link, entra na conta e avalia
  const c = await (await browser.newContext()).newPage();
  await enter(c, new URL(link).pathname, 'cliente');
  await expect(c.getByRole('heading', { level: 1 })).toContainText('marcou você num trabalho');
  await c.getByRole('button', { name: 'Confirmar e avaliar' }).click();
  await expect(c.getByTestId('review-done')).toHaveCount(0); // a nota é obrigatória
  await c.getByText('4 de 5: Muito bom').click();
  await c.getByLabel('Comentário (opcional)').fill('Resolveu o vazamento no mesmo dia.');
  await c.getByRole('button', { name: 'Confirmar e avaliar' }).click();
  await expect(c.getByTestId('review-done')).toContainText('4 de 5');

  // qualquer pessoa vê no post; o prestador recebe o aviso
  const v = await (await browser.newContext()).newPage();
  await enter(v, `/comunidade/${post}`);
  const review = v.getByTestId('client-review');
  await expect(review).toContainText('4 de 5');
  await expect(review).toContainText('Resolveu o vazamento no mesmo dia.');
  await v.goto('/p/carlos-demo');
  await expect(v.getByTestId('client-reviews')).toContainText('4,0 de 5');
  await page.goto('/notificacoes');
  await expect(page.getByText(/avaliou seu trabalho com 4 de 5/)).toBeVisible();
  await page.goto(`/comunidade/${post}`);
  await expect(page.getByTestId('tag-client')).toHaveCount(0);
});

test('outra pessoa não usa o convite de quem já abriu', async ({ page }) => {
  const carlos = (await admin.from('provider_profiles').select('id').eq('slug', 'carlos-demo').single()).data!.id;
  const post = (await admin.from('posts').select('id').eq('author_id', carlos).eq('kind', 'trabalho').limit(1).single()).data!.id;
  const tag = (await admin.from('post_client_tags').select('token').eq('post_id', post).single()).data!;
  await enter(page, `/avaliar/${tag.token}`, 'empresa');
  await expect(page.getByTestId('review-unavailable')).toContainText('Convite indisponível');
});
