import { test } from '@playwright/test';
import { enter, expect } from './helpers';

// V5, Fase 1, entrega 1: navegação social (Início · Rede · Criar · Descobrir · Perfil).

test('Rede reúne conexões, comunidades e mensagens, sem confundir conexão com seguir', async ({ page, isMobile }) => {
  await enter(page, '/rede', 'cliente');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sua rede');
  const nav = page.getByRole('navigation', { name: isMobile ? 'Navegação rápida' : 'Principal' });
  await expect(nav.getByRole('link', { name: 'Rede' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('rede-conexoes').getByTestId('rede-conexao').first()).toContainText('Carlos');
  await expect(page.getByTestId('rede-comunidades')).toContainText('Vizinhos do Centro');
  await expect(page.getByTestId('rede-mensagens')).toContainText('Carlos');
  // telefone nunca aparece na Rede
  await expect(page.locator('main')).not.toContainText(/\(67\)|9\d{4}-\d{4}/);
  await page.getByTestId('rede-conexao').first().click();
  await expect(page).toHaveURL(/\/pessoa\//);
  await expect(nav.getByRole('link', { name: 'Rede' })).toHaveAttribute('aria-current', 'page');
});

test('links antigos da comunidade abrem o feed da Início com os mesmos filtros', async ({ page }) => {
  await enter(page, '/comunidade?tipo=pedido', 'cliente');
  await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search; }).toBe('/?tipo=pedido');
  await expect(page.getByTestId('home-posts').getByTestId('post')).toHaveCount(1);
  // com filtro, a Início mostra só o feed (sem a faixa do céu)
  await expect(page.getByTestId('home-dawn')).toHaveCount(0);
  await page.getByRole('link', { name: 'Limpar filtros' }).click();
  await expect(page.getByTestId('home-dawn')).toBeVisible();
});

test('Perfil traz a Agenda no topo, e a Agenda continua no endereço de sempre', async ({ page, isMobile }) => {
  await enter(page, '/perfil', 'cliente');
  const first = page.getByTestId('perfil-links').getByRole('link').first();
  await expect(first).toHaveAttribute('href', '/agenda');
  await first.click();
  await expect(page).toHaveURL(/\/agenda$/);
  const nav = page.getByRole('navigation', { name: isMobile ? 'Navegação rápida' : 'Principal' });
  await expect(nav.getByRole('link', { name: 'Perfil' })).toHaveAttribute('aria-current', 'page');
});

test('busca do topo leva à busca de profissionais', async ({ page, isMobile }) => {
  await enter(page, '/', 'cliente');
  if (isMobile) {
    await page.getByTestId('top-search-link').click();
    await expect(page).toHaveURL(/\/buscar/);
  } else {
    await page.getByTestId('top-search').getByLabel('Buscar serviço ou profissional').fill('chuveiro');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/buscar\?q=chuveiro/);
  }
});
