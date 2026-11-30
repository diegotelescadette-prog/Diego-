import { test } from '@playwright/test';
import { admin, enter, expect } from './helpers';

test('erro na tela de alguém aparece para a equipe, o dono é avisado no sino e marca como resolvido', async ({ page, request }) => {
  await admin.from('rate_events').delete().eq('kind', 'erro-app'); // limite por aparelho: os testes vêm todos do mesmo lugar
  // Erros iguais a menos de números são o mesmo erro: o texto do teste muda só com letras.
  const msg = `Falha de teste na tela ${Array.from({ length: 10 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('')}`;
  expect((await request.post('/api/erro', { data: { message: msg, path: '/comercio' } })).status()).toBe(204);
  await enter(page, '/notificacoes', 'admin');
  await expect(page.getByText(`Erro novo no app (na tela de alguém): ${msg}`)).toBeVisible();
  await page.goto('/admin?aba=erros');
  const item = page.getByTestId('erro').filter({ hasText: msg });
  await expect(item).toContainText('Na tela de alguém · /comercio · 1 vez');
  await item.getByRole('button', { name: 'Marcar como resolvido' }).click();
  await expect(page.getByTestId('erro').filter({ hasText: msg })).toHaveCount(0);
  await page.goto('/admin?aba=erros&status=todos');
  await expect(page.getByTestId('erro').filter({ hasText: msg })).toContainText('Resolvido em');
  await page.goto('/admin?aba=historico');
  await expect(page.getByText('Marcou erro do app como resolvido').first()).toBeVisible();
});
