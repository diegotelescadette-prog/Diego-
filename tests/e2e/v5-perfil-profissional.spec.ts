import { test } from '@playwright/test';
import sharp from 'sharp';
import { admin, demoEmail, enter, expect, reseed } from './helpers';

// V5, Fase 3, entrega 7: perfil profissional (capa, frase, "Aberto a trabalho", abas e o currículo que a pessoa escolhe mostrar).
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const idOf = async (local: string) => (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === demoEmail(local))!.id;

test('perfil de quem procura trabalho: frase, selo "Aberto a trabalho", experiência e habilidades, sem contato', async ({ page }) => {
  const joana = await idOf('candidata');
  await enter(page, `/pessoa/${joana}`);
  const card = page.getByTestId('person-card');
  await expect(card.getByTestId('profile-headline')).toHaveText('Recepcionista e auxiliar administrativa');
  await expect(card.getByTestId('open-to-work')).toContainText('Aberto a trabalho: Auxiliar administrativo, Recepcionista');
  const tabs = page.getByTestId('profile-tabs').getByRole('link');
  await expect(tabs).toHaveText(['Sobre', 'Experiência', 'Habilidades', 'Recomendações']);
  await tabs.filter({ hasText: 'Experiência' }).click();
  const exp = page.getByTestId('profile-experience');
  await expect(exp.getByTestId('pro-exp').first()).toContainText('Recepcionista');
  await expect(exp.getByTestId('pro-exp').first()).toContainText('Atual');
  await expect(exp.getByTestId('pro-cert')).toContainText('Informática básica (demo)');
  await page.getByTestId('profile-tabs').getByRole('link', { name: 'Habilidades' }).click();
  await expect(page.getByTestId('pro-skill')).toHaveText(['Pacote Office', 'Atendimento ao público', 'Organização']);
  // nunca telefone, e-mail nem nome completo
  const html = await page.content();
  for (const s of ['67988887777', '(67) 98888-7777', demoEmail('candidata')]) expect(html).not.toContain(s);
});

test('editar o próprio perfil: capa, frase, sobre e "Aberto a trabalho"; sem currículo, as opções do currículo ficam travadas', async ({ page }) => {
  await enter(page, '/perfil');
  await page.getByTestId('perfil-editar').click();
  await expect(page).toHaveURL(/\/perfil\/editar$/);
  await expect(page.getByTestId('pro-show-exp')).toBeDisabled();
  await page.getByTestId('cover-input').setInputFiles({ name: 'capa.png', mimeType: 'image/png',
    buffer: await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3c6e71' } }).png().toBuffer() });
  await expect(page.getByTestId('cover-msg')).toHaveText('Capa atualizada.');
  await page.getByLabel('Sua frase profissional').fill('Pintor de paredes e acabamentos');
  await page.getByLabel('Sobre você').fill('Pinto casas e apartamentos em Campo Grande há 8 anos.');
  await page.getByTestId('pro-open').check();
  await page.getByLabel('Que trabalho você procura?').fill('Pintor, Ajudante de obra');
  await page.getByRole('button', { name: 'Salvar perfil' }).click();
  await expect(page.getByTestId('pro-msg')).toContainText('Perfil salvo.');
  await page.getByTestId('pro-msg').getByRole('link', { name: 'Ver meu perfil' }).click();
  const card = page.getByTestId('person-card');
  await expect(card.getByTestId('profile-headline')).toHaveText('Pintor de paredes e acabamentos');
  await expect(card.getByTestId('open-to-work')).toContainText('Pintor, Ajudante de obra');
  await expect(card.getByTestId('profile-cover').locator('img')).toHaveAttribute('src', /\/cover-[0-9a-f-]+\.webp$/);
  await expect(page.getByTestId('profile-about')).toContainText('Pinto casas e apartamentos');
  await expect(page.getByTestId('profile-resume-tip')).toBeVisible();
  await expect(card.getByTestId('edit-profile')).toHaveAttribute('href', '/perfil/editar');
});
