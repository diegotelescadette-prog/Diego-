import { test } from '@playwright/test';
import { enter, expect } from './helpers';

// V5, Fase 4, entrega 13: Descobrir com filtros por categoria e bairro (só leitura, sem mudar dados).

test('Descobrir: Vagas e Currículo primeiro, pessoas, profissionais, empresas e trabalhos, sem telefone', async ({ page }) => {
  await enter(page, '/descobrir', 'leitor');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Descobrir Campo Grande');
  // Trabalho e currículo vêm antes das outras seções
  const order = await page.locator('main section[data-testid], main [data-testid="descobrir-trabalho"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order.indexOf('descobrir-trabalho')).toBeLessThan(order.indexOf('descobrir-pessoas'));
  expect(order.indexOf('descobrir-vagas')).toBeLessThan(order.indexOf('descobrir-empresas'));
  await expect(page.getByTestId('descobrir-atalho-vagas')).toHaveAttribute('href', '/vagas');
  await expect(page.getByTestId('descobrir-atalho-curriculo')).toHaveAttribute('href', '/curriculo');

  await expect(page.getByTestId('descobrir-pessoa').first()).toBeVisible();
  await expect(page.getByTestId('descobrir-profissional').first()).toBeVisible();
  const loja = page.getByTestId('descobrir-empresa').filter({ hasText: 'Doces da Bia' });
  await expect(loja).toContainText(/1 seguidor/);
  await expect(loja).toHaveAttribute('href', '/comercio/loja/doces-da-bia-demo');
  await expect(page.getByTestId('descobrir-trabalho-item').first()).toBeVisible();
  await expect(page.getByTestId('descobrir-comunidade').first()).toBeVisible();
  // Nenhum telefone na página
  expect(await page.locator('main').innerText()).not.toMatch(/\(?\d{2}\)?\s?9?\d{4}-?\d{4}/);
  await expect(page.locator('main a[href^="tel:"], main a[href*="wa.me"]')).toHaveCount(0);
});

test('filtros por categoria e bairro ficam no endereço e mudam as seções', async ({ page }) => {
  await enter(page, '/descobrir', 'leitor');
  const f = page.getByTestId('descobrir-filtros');
  await f.getByTestId('filtro-categoria').selectOption({ label: 'Hidráulica e manutenção' });
  await f.getByTestId('filtro-aplicar').click();
  await expect(page).toHaveURL(/\/descobrir\?categoria=hidraulica-e-manutencao/);
  await expect(page.getByTestId('filtro-ativo')).toContainText('Hidráulica e manutenção · toda a cidade');
  await expect(page.getByTestId('descobrir-profissionais')).toContainText('Profissionais de Hidráulica e manutenção');
  await expect(page.getByTestId('descobrir-profissional').filter({ hasText: 'Carlos Hidráulica' })).toBeVisible();
  await expect(page.getByTestId('descobrir-profissional').filter({ hasText: /Elétrica|Frio/ })).toHaveCount(0);
  await expect(page.getByTestId('descobrir-empresas')).toHaveCount(0); // categoria de serviço não vale para lojas
  await expect(page.getByTestId('descobrir-profissionais').getByRole('link', { name: 'Ver tudo' })).toHaveAttribute('href', /\/buscar\?categoria=hidraulica-e-manutencao/);
  // o filtro continua ao recarregar
  await page.reload();
  await expect(page.getByTestId('filtro-categoria')).toHaveValue('hidraulica-e-manutencao');

  // bairro: só a loja do Centro
  await page.goto('/descobrir?bairro=centro');
  await expect(page.getByTestId('filtro-bairro')).toHaveValue('centro');
  await expect(page.getByTestId('descobrir-empresa')).toHaveCount(1);
  await expect(page.getByTestId('descobrir-empresa')).toContainText('Doces da Bia');
  await page.getByTestId('filtro-limpar').click();
  await expect(page).toHaveURL(/\/descobrir$/);
  await expect(page.getByTestId('descobrir-empresa')).toHaveCount(2);
});
