import { test } from '@playwright/test';
import { admin, enter, expect, profileId, reseed } from './helpers';

// V5, Fase 5, entrega 17: indicadores de engajamento.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

test('Seu desempenho: a visita de outra pessoa conta, a própria não, e dá para ver 30 dias', async ({ browser }) => {
  const carlosId = await profileId('carlos-demo');
  await admin.from('profile_visits').delete().eq('owner_id', carlosId);

  const visitante = await browser.newPage();
  await enter(visitante, '/p/carlos-demo', 'cliente');
  await expect(visitante.getByRole('heading', { level: 1 })).toBeVisible();
  await visitante.reload(); // mesma pessoa no mesmo dia conta uma vez
  await visitante.close();

  const page = await browser.newPage();
  await enter(page, '/conta', 'prestador-carlos');
  await page.getByRole('link', { name: 'Seu desempenho' }).first().click();
  await expect(page).toHaveURL(/\/desempenho$/);
  await expect(page.getByRole('heading', { name: 'Seu desempenho' })).toBeVisible();
  await page.goto('/p/carlos-demo'); // a própria visita não conta
  await page.goto('/desempenho');
  await expect(page.getByTestId('perf-visitas_perfil').getByTestId('perf-value')).toHaveText('1');
  await expect(page.getByTestId('perf-whatsapp')).toBeVisible();
  await expect(page.getByTestId('perf-visitas_loja')).toHaveCount(0); // sem loja, sem visitas à loja
  await expect(page.getByText('Últimos 7 dias')).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: 'Últimos 30 dias' }).click();
  await expect(page).toHaveURL(/dias=30/);
  await expect(page.getByRole('link', { name: 'Últimos 30 dias' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('perf-visitas_perfil')).toContainText('aos 30 dias anteriores');
  await expect(page.getByTestId('perf-metrics')).not.toContainText('Ana Cliente');
  await page.close();
});

test('loja: o dono vê visitas à loja; sem conta vai para o login', async ({ page }) => {
  await page.goto('/desempenho');
  await expect(page).toHaveURL(/\/entrar\?next=%2Fdesempenho|\/entrar\?next=\/desempenho/);
  await enter(page, '/comercio/loja/doces-da-bia-demo', 'lojista');
  await page.getByTestId('shop-performance').click();
  await expect(page).toHaveURL(/\/desempenho/);
  await expect(page.getByTestId('perf-visitas_loja')).toBeVisible();
});

test('admin: engajamento da rede só em números', async ({ page }) => {
  await enter(page, '/admin', 'admin');
  const eng = page.getByTestId('engagement');
  await expect(eng.getByRole('heading', { name: 'Engajamento da rede' })).toBeVisible();
  await expect(eng.getByTestId('eng-dau')).toBeVisible();
  await expect(eng.getByTestId('eng-wau')).toBeVisible();
  await expect(eng.getByTestId('eng-mau')).toBeVisible();
  await expect(eng.getByTestId('eng-days').locator('tbody tr')).toHaveCount(14);
});
