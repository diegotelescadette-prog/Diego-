import { test } from '@playwright/test';
import { admin, enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const inDays = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande' }).format(new Date(Date.now() + n * 86_400_000));

test('marcar pela conversa, confirmar, telefone liberado pelos dois, alguém de confiança acompanha, check-in e ajuda', async ({ page, browser }, info) => {
  const title = `Orçamento da pia ${info.project.name}`;
  await enter(page, '/mensagens', 'cliente');
  await page.getByTestId('inbox-row').filter({ hasText: 'Carlos Hidráulica' }).click();
  await page.getByTestId('chat-encontro').click();
  await expect(page).toHaveURL(/\/encontros\/novo\?com=/);
  const form = page.getByTestId('meeting-form');
  await expect(form).toContainText('Carlos Hidráulica');
  await form.getByLabel('Visita para orçamento').check();
  await form.getByLabel('Assunto').fill(title);
  await form.getByLabel('Dia').fill(inDays(2));
  await form.getByLabel('Hora').fill('10:00');
  await expect(form.getByTestId('meeting-public-place')).toBeVisible();
  await form.getByTestId('meeting-public-place').selectOption({ label: 'Shopping Campo Grande, praça de alimentação' });
  await form.getByTestId('meeting-submit').click();
  await expect(page).toHaveURL(/\/encontros\/[0-9a-f-]{36}\?ok=/);
  await expect(page.getByTestId('meeting-msg')).toContainText('Convite enviado');
  await expect(page.getByTestId('meeting-waiting')).toContainText('Aguardando Carlos');
  await expect(page.getByTestId('meeting-place')).toContainText('Local público sugerido');
  const meetingUrl = new URL(page.url()).pathname;
  const id = meetingUrl.split('/').pop()!;

  // Carlos recebe o aviso e confirma
  const k = await (await browser.newContext()).newPage();
  await enter(k, '/notificacoes', 'prestador-carlos');
  await k.getByRole('link', { name: new RegExp(`convidou você para “${title}”`) }).first().click();
  await expect(k).toHaveURL(new RegExp(`/encontros/${id}$`));
  await k.getByTestId('meeting-accept').click();
  await expect(k.getByTestId('meeting-status')).toHaveText('Encontro confirmado');
  await expect(k.getByTestId('meeting-safety')).toBeVisible();
  await expect(k.getByTestId('phone-masked')).toContainText('(••) •••••-••');
  await k.getByTestId('phone-share').click();
  await expect(k.getByTestId('meeting-msg')).toContainText('aparece quando a outra pessoa também aceitar');
  await expect(k.getByTestId('phone-full')).toHaveCount(0);

  // a cliente também aceita mostrar: o telefone aparece para os dois
  await page.goto(meetingUrl);
  await expect(page.getByTestId('meeting-phone')).toContainText('já aceitou mostrar o telefone');
  await page.getByTestId('phone-share').click();
  await expect(page.getByTestId('phone-full')).toHaveText(/^\(\d{2}\) \d{4,5}-\d{4}$/);

  // compartilhar com alguém de confiança
  await page.getByTestId('share-create').click();
  const wa = decodeURIComponent((await page.getByTestId('share-whatsapp').getAttribute('href'))!);
  expect(wa).toContain('https://wa.me/?text=');
  expect(wa).toContain(title);
  const shared = wa.match(/https?:\/\/[^\s]+\/acompanhar\/[0-9a-f]{36}/)![0];
  const friend = await (await browser.newContext()).newPage();
  await friend.goto(new URL(shared).pathname);
  await expect(friend.getByTestId('shared-meeting')).toContainText('Carlos Hidráulica');
  await expect(friend.getByTestId('shared-meeting')).toContainText('Shopping Campo Grande');
  await expect(friend.getByTestId('shared-status')).toContainText('ainda não chegou');
  await expect(friend.getByTestId('shared-meeting')).not.toContainText(/\d{5}-\d{4}/);

  // na hora do encontro: check-in, e quem acompanha vê
  await admin.from('meetings').update({ starts_at: new Date(Date.now() + 10 * 60_000).toISOString() }).eq('id', id);
  await page.reload();
  await page.getByTestId('checkin').click();
  await expect(page.getByTestId('my-checkin')).toContainText('Você chegou às');
  await friend.reload();
  await expect(friend.getByTestId('shared-status')).toContainText('chegou às');

  // botão de ajuda sempre visível
  await page.getByTestId('help-button').click();
  await page.getByLabel('Avisar a equipe do Próximo').fill(`Preciso de ajuda ${info.project.name}`);
  await page.getByTestId('help-send').click();
  await expect(page.getByTestId('meeting-msg')).toContainText('equipe do Próximo recebeu');
  await friend.reload();
  await expect(friend.getByTestId('shared-help')).toContainText('pediu ajuda');
  const a = await (await browser.newContext()).newPage();
  await enter(a, '/admin?aba=encontros', 'admin');
  await expect(a.getByTestId('ajuda-encontro').filter({ hasText: `Preciso de ajuda ${info.project.name}` })).toBeVisible();

  // adicionar ao calendário
  const ics = await page.request.get(`/api/encontros/${id}/calendario`);
  expect(ics.headers()['content-type']).toContain('text/calendar');
  expect(await ics.text()).toContain('TRIGGER:-PT1H');
  // a agenda mostra o encontro
  await page.goto('/agenda');
  await expect(page.getByTestId('agenda-item').filter({ hasText: title })).toContainText('Confirmado');
});

test('agenda unificada: encontro no endereço conferido, remarcar pede nova confirmação, cancelar com motivo', async ({ page, browser }) => {
  await enter(page, '/agenda', 'empresa');
  const item = page.getByTestId('agenda-item').filter({ hasText: 'Conversa sobre doces' });
  await expect(item).toContainText('Reunião');
  await expect(item).toContainText('com Bia Lojista (demo)');
  await item.click();
  await expect(page.getByTestId('meeting-place')).toContainText('Local verificado');
  await expect(page.getByTestId('meeting-place')).toContainText('Rua 14 de Julho');
  await page.getByTestId('meeting-reschedule').locator('summary').click();
  await page.getByLabel('Novo dia').fill(inDays(5));
  await page.getByLabel('Nova hora').fill('15:30');
  await page.getByRole('button', { name: 'Enviar novo horário' }).click();
  await expect(page.getByTestId('meeting-msg')).toContainText('Novo horário enviado');
  await expect(page.getByTestId('meeting-status')).toHaveText('Aguardando resposta');

  const b = await (await browser.newContext()).newPage();
  await enter(b, '/agenda', 'lojista');
  await expect(b.getByTestId('agenda-awaiting').getByTestId('agenda-item')).toContainText('15:30');
  await b.getByTestId('agenda-awaiting').getByTestId('agenda-item').click();
  await b.getByTestId('meeting-cancel').locator('summary').click();
  await b.getByLabel('Motivo do cancelamento').fill('Fechei a encomenda por telefone');
  await b.getByTestId('meeting-cancel-submit').click();
  await expect(b.getByTestId('meeting-status')).toHaveText('Cancelado');
  await expect(b.getByTestId('meeting-cancel-reason')).toContainText('Fechei a encomenda');

  await page.goto('/notificacoes');
  await expect(page.getByText(/cancelou “Conversa sobre doces/)).toBeVisible();
  await page.goto('/agenda');
  await expect(page.getByTestId('agenda-item').filter({ hasText: 'Conversa sobre doces' })).toHaveCount(0);
  // quem não tem ligação no app não marca encontro
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const leitor = users.users.find((u) => u.email === 'leitor@demo.resolveaqui.test')!.id;
  await page.goto(`/encontros/novo?com=${leitor}`);
  await expect(page.getByTestId('meeting-error')).toContainText('só pode marcar encontro');
});
