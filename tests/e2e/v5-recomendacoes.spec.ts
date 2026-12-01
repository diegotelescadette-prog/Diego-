import { test } from '@playwright/test';
import { admin, demoEmail, enter, expect, reseed } from './helpers';

// V5, Fase 3, entrega 8: confirmar habilidades e recomendações escritas.
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const idOf = async (local: string) => (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === demoEmail(local))!.id;

test('conexão confirma habilidade e escreve recomendação; a dona oculta e mostra; quem visita denuncia', async ({ browser, page }) => {
  const [joana, conexao] = [await idOf('candidata'), await idOf('contratante')];
  await admin.from('member_recommendations').delete().eq('user_id', joana);
  await admin.from('member_accounts').update({ created_at: new Date(Date.now() - 30 * 864e5).toISOString() }).eq('user_id', conexao);

  // a conexão confirma "Pacote Office"
  await enter(page, `/pessoa/${joana}?aba=habilidades`, 'contratante');
  const office = page.getByTestId('pro-skill-row').filter({ hasText: 'Pacote Office' });
  await office.getByTestId('pro-skill-endorse').click();
  await expect(office.getByTestId('pro-skill-endorse')).toHaveText('✓ Confirmado');
  await expect(office.getByTestId('pro-skill-count')).toHaveText('1 confirmação');
  await page.reload();
  await expect(page.getByTestId('pro-skill-row').filter({ hasText: 'Atendimento ao público' }).getByTestId('pro-skill-count')).toHaveText('1 confirmação');

  // escreve a recomendação (identificada)
  await page.getByTestId('profile-tabs').getByRole('link', { name: 'Recomendações' }).click();
  const form = page.getByTestId('rec-form');
  await form.getByText('Trabalhou junto').click();
  await form.getByLabel('Sua recomendação').fill('Curta');
  await form.getByRole('button', { name: 'Publicar recomendação' }).click();
  await expect(page.getByTestId('rec-error')).toContainText('20 letras');
  await form.getByLabel('Sua recomendação').fill('Trabalhamos juntas na recepção da clínica. Pontual, organizada e muito educada.');
  await form.getByRole('button', { name: 'Publicar recomendação' }).click();
  // publicada: aparece logo na lista, e o formulário dá lugar a Editar e Apagar
  await expect(page.getByTestId('rec-item')).toHaveCount(1);
  await expect(page.getByTestId('rec-form')).toHaveCount(0);
  await page.reload();
  const item = page.getByTestId('rec-item').first();
  const { data: nm } = await admin.from('member_names').select('name').eq('user_id', conexao).single();
  await expect(item.getByTestId('rec-author')).toHaveText(nm!.name);
  await expect(item).toContainText('Trabalhou junto');
  await expect(item.getByTestId('rec-body')).toContainText('Pontual, organizada');

  // a dona recebe o aviso, oculta e mostra de novo
  const ctx = await browser.newContext();
  const dona = await ctx.newPage();
  await enter(dona, '/notificacoes', 'candidata');
  await dona.getByText('escreveu uma recomendação sobre você').click();
  await expect(dona).toHaveURL(new RegExp(`/pessoa/${joana}\\?aba=recomendacoes`));
  await dona.getByTestId('rec-toggle-hidden').click();
  await expect(dona.getByTestId('rec-hidden')).toBeVisible();
  const ctxL = await browser.newContext();
  const leitor = await ctxL.newPage();
  await enter(leitor, `/pessoa/${joana}?aba=recomendacoes`, 'leitor');
  // oculta: para quem visita não sobra recomendação, e a aba nem aparece
  await expect(leitor.getByTestId('rec-item')).toHaveCount(0);
  await expect(leitor.getByTestId('profile-tabs').getByRole('link', { name: 'Recomendações' })).toHaveCount(0);
  await dona.getByTestId('rec-toggle-hidden').click();
  await expect(dona.getByTestId('rec-hidden')).toHaveCount(0);
  await ctx.close();

  // de volta no perfil: quem visita vê, mas não pode escrever (não é conexão nem cliente), e pode denunciar
  await leitor.reload();
  await expect(leitor.getByTestId('rec-who-can')).toBeVisible();
  await leitor.getByTestId('rec-report').click();
  await leitor.getByTestId('rec-report-falsa').click();
  await expect(leitor.getByTestId('rec-report-msg')).toContainText('Denúncia enviada');
  await ctxL.close();
});
