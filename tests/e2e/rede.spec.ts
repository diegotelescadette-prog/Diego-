import { test } from '@playwright/test';
import { admin, enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const idOf = async (local: string) => {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  return data.users.find((u) => u.email === `${local}@demo.resolveaqui.test`)!.id;
};

test('conectar pela página da pessoa e aceitar pelo aviso', async ({ page, browser }) => {
  const bia = await idOf('lojista');
  await enter(page, `/pessoa/${bia}`, 'leitor');
  await expect(page.getByTestId('person-card')).toContainText('Bia Lojista (demo)');
  // a Bia tem loja ativa: desde a V5 (Fase 4) lojas recebem mensagem mesmo sem conexão
  await expect(page.getByTestId('btn-mensagem')).toBeVisible();
  await page.getByTestId('btn-conectar').click();
  await expect(page.getByTestId('person-msg')).toHaveText('Pedido de conexão enviado.');
  await expect(page.getByTestId('btn-cancelar')).toBeVisible();

  const b = await (await browser.newContext()).newPage();
  await enter(b, '/notificacoes', 'lojista');
  await b.getByRole('link', { name: /quer se conectar com você/ }).click();
  await expect(b).toHaveURL(/\/conexoes$/);
  await b.getByTestId('connection-request').getByRole('button', { name: 'Aceitar' }).click();
  await expect(b.getByTestId('connection').filter({ hasText: 'Léo Leitor (demo)' })).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('conectados')).toBeVisible();
  await expect(page.getByTestId('person-connections')).toHaveText('2 conexões');
  await expect(page.getByTestId('btn-mensagem')).toBeVisible();
});

test('mensagens: conversa ao vivo, alerta de Pix e contador no topo', async ({ page, browser }) => {
  await enter(page, '/', 'cliente');
  await expect(page.getByTestId('inbox-count')).toHaveText('1');
  await page.getByTestId('inbox-link').click();
  await page.getByTestId('inbox-row').filter({ hasText: 'Carlos Hidráulica' }).click();
  await expect(page.getByTestId('message')).toHaveCount(2);
  await expect(page.getByTestId('inbox-count')).toHaveCount(0);

  const k = await (await browser.newContext()).newPage();
  await enter(k, '/mensagens', 'prestador-carlos');
  await k.getByTestId('inbox-row').first().click();
  await k.getByLabel('Mensagem').fill('Fechado! Para segurar o horário, me faz um Pix de sinal?');
  await k.getByTestId('send').click();
  await expect(k.getByTestId('message')).toHaveCount(3);
  await expect(k.getByTestId('money-alert')).toHaveCount(0); // quem manda não vê o alerta

  // chega sozinho para a cliente, com o alerta
  await expect(page.getByTestId('message')).toHaveCount(3, { timeout: 15000 });
  await expect(page.getByTestId('money-alert')).toBeVisible();
  await page.getByTestId('message').last().getByRole('button', { name: 'Denunciar' }).click();
  await page.getByRole('button', { name: 'Golpe ou pedido de dinheiro' }).click();
  await expect(page.getByText('Denúncia enviada.')).toBeVisible();
  // ofensa não sai
  await page.getByLabel('Mensagem').fill('seu idiota');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('chat-error')).toContainText('mais carinho');

  const a = await (await browser.newContext()).newPage();
  await enter(a, '/admin?aba=mensagens', 'admin');
  await expect(a.getByTestId('denuncia-mensagem')).toContainText('Pix de sinal');
});

test('comunidades: entrar no bairro, publicar só nele, grupo fechado com aprovação', async ({ page, browser }) => {
  await enter(page, '/rede', 'empresa');
  await page.getByTestId('rede-ver-comunidades').click();
  await expect(page).toHaveURL(/\/comunidades$/);
  await page.getByTestId('community-card').filter({ hasText: 'Vizinhos do Centro' }).click();
  await expect(page.getByTestId('community-feed')).toContainText('feira da Rua 14');
  await page.getByTestId('community-join').click();
  await expect(page.getByTestId('community-msg')).toHaveText('Você entrou na comunidade.');
  await page.getByTestId('community-post').click();
  await expect(page.getByTestId('composer-community')).toContainText('Vizinhos do Centro');
  await page.locator('main').getByRole('textbox').first().fill('Alguém indica uma costureira no Centro?');
  await page.getByRole('button', { name: 'Publicar' }).click();
  await expect(page).toHaveURL(/\/comunidade\/[0-9a-f-]{36}/);
  await page.goto('/comunidade');
  await expect(page.getByText('Alguém indica uma costureira no Centro?')).toHaveCount(0); // fica só na comunidade
  await page.goto('/comunidades/bairro-centro');
  await expect(page.getByTestId('community-feed')).toContainText('costureira');

  // grupo fechado
  await page.goto('/comunidades/maes-empreendedoras-cg-demo');
  await expect(page.getByTestId('community-closed')).toBeVisible();
  await page.getByTestId('community-join').click();
  await expect(page.getByTestId('community-msg')).toContainText('Pedido enviado');
  const m = await (await browser.newContext()).newPage();
  await enter(m, '/comunidades/maes-empreendedoras-cg-demo?aba=moderacao', 'lojista');
  await m.getByTestId('community-pending').getByRole('button', { name: 'Aprovar' }).click();
  await expect(m.getByTestId('community-msg')).toHaveText('Pedido aprovado.');
  await page.reload();
  await expect(page.getByTestId('community-feed')).toContainText('vendeu em feira');
});
