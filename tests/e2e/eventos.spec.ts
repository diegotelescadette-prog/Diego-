import { test } from '@playwright/test';
import { admin, enter, expect, reseed } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

const inDays = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande' }).format(new Date(Date.now() + n * 86_400_000));

test('organizador verificado cria, a equipe aprova, a pessoa se inscreve e o QR faz o check-in', async ({ page, browser }, info) => {
  const title = `Oficina de orçamento ${info.project.name}`;
  // quem não foi verificado não cria
  const c = await (await browser.newContext()).newPage();
  await enter(c, '/eventos/novo', 'cliente');
  await expect(c.getByTestId('event-not-verified')).toBeVisible();

  await enter(page, '/criar', 'empresa');
  await page.getByTestId('criar-evento').click();
  const form = page.getByTestId('event-form');
  await form.getByLabel('Tipo').selectOption('oficina');
  await form.getByLabel('Título').fill(title);
  await form.getByLabel('Sobre o evento').fill('Como montar um orçamento claro para o cliente, com exemplos práticos.');
  await form.getByLabel('Dia', { exact: true }).fill(inDays(2));
  await form.getByLabel('Começa').fill('19:00');
  await form.getByLabel('Termina', { exact: true }).fill('21:00');
  await form.getByLabel('Endereço').fill('Rua 14 de Julho, 2000, sala 5');
  await form.getByLabel('Bairro').selectOption({ label: 'Centro' });
  await form.getByLabel('Vagas').fill('25');
  await form.getByTestId('event-submit').click();
  await expect(page.getByTestId('event-msg')).toContainText('A equipe do Próximo confere');
  await expect(page.getByTestId('event-status')).toHaveText('Aguardando a equipe aprovar');
  const id = new URL(page.url()).pathname.split('/').pop()!;

  const l = await (await browser.newContext()).newPage();
  await enter(l, '/eventos', 'leitor');
  await expect(l.getByTestId('event-card').filter({ hasText: title })).toHaveCount(0);

  const a = await (await browser.newContext()).newPage();
  await enter(a, '/admin?aba=eventos', 'admin');
  const card = a.getByTestId('evento-pendente').filter({ hasText: title });
  await card.getByRole('button', { name: 'Aprovar e publicar' }).click();
  await expect(a.getByText('Evento aprovado e no ar')).toBeVisible();

  await l.reload();
  await l.getByTestId('event-card').filter({ hasText: title }).click();
  await expect(l.getByTestId('event-spots')).toHaveText('Restam 25 vagas');
  await l.getByTestId('event-register').click();
  await expect(l.getByTestId('event-msg')).toContainText('Inscrição feita');
  await expect(l.getByTestId('event-ticket').locator('svg')).toBeVisible();
  const code = (await l.getByTestId('ticket-code').textContent())!.replace('-', '');
  expect(code).toMatch(/^[A-Z2-9]{8}$/);
  await l.goto('/agenda');
  await expect(l.getByTestId('agenda-item').filter({ hasText: title })).toContainText('Inscrição confirmada');

  // na hora: o QR abre o check-in do organizador com o código
  await admin.from('events').update({ starts_at: new Date(Date.now() - 10 * 60_000).toISOString(), ends_at: new Date(Date.now() + 60 * 60_000).toISOString() }).eq('id', id);
  await page.goto(`/eventos/${id}/checkin?codigo=${code}`);
  await expect(page.getByTestId('checkin-ticket')).toContainText('Léo Leitor (demo)');
  await page.getByTestId('checkin-confirm').click();
  await expect(page.getByTestId('checkin-msg')).toHaveText('Entrada confirmada: Léo Leitor (demo).');
  await expect(page.getByTestId('attendee')).toContainText('Entrou às');
  // digitar o mesmo código de novo avisa que já entrou
  await page.getByLabel('Código do ingresso').fill(`${code.slice(0, 4)}-${code.slice(4)}`);
  await page.getByTestId('checkin-code-submit').click();
  await expect(page.getByTestId('checkin-msg')).toContainText('já tinha entrado');
  // quem não organiza não faz check-in
  await l.goto(`/eventos/${id}/checkin?codigo=${code}`);
  await expect(l.getByTestId('checkin-denied')).toBeVisible();
  await l.goto(`/eventos/${id}`);
  await expect(l.getByTestId('ticket-checked')).toBeVisible();
});

test('depois do evento: avaliação, certificado em PDF e validação pública', async ({ page, browser }) => {
  await enter(page, '/agenda?ver=anteriores', 'cliente');
  await page.getByTestId('agenda-item').filter({ hasText: 'Atendimento ao cliente pelo WhatsApp' }).click();
  await expect(page).toHaveURL(/\/eventos\/[0-9a-f-]{36}$/);
  const rate = page.getByTestId('event-rate');
  await rate.getByLabel('5').check();
  await rate.getByLabel('Comentário (opcional)').fill('Aprendi muito.');
  await rate.getByRole('button', { name: 'Enviar avaliação' }).click();
  await expect(page.getByTestId('event-msg')).toHaveText('Obrigado pela avaliação.');
  await expect(page.getByTestId('event-rating')).toContainText('Nota 5 de 5 (1 avaliação)');
  const href = await page.getByTestId('event-certificate').getAttribute('href');
  const pdf = await page.request.get(href!);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');

  const { data: ev } = await admin.from('events').select('id').eq('title', 'Atendimento ao cliente pelo WhatsApp (demo)').single();
  const { data: reg } = await admin.from('event_registrations').select('code').eq('event_id', ev!.id).single();
  const anon = await (await browser.newContext()).newPage();
  await anon.goto(`/certificado/${reg!.code}`);
  await expect(anon.getByTestId('certificate-valid')).toContainText('Ana Cliente (demo)');
  await expect(anon.getByTestId('certificate-valid')).toContainText('Atendimento ao cliente pelo WhatsApp');
  await anon.goto('/certificado/ZZZZZZZZ');
  await expect(anon.getByTestId('certificate-invalid')).toBeVisible();

  // a palestra de demonstração está na lista (daqui a 10 dias, fora de "Esta semana")
  await page.goto('/eventos');
  await expect(page.getByTestId('event-card').filter({ hasText: 'MEI na prática' })).toContainText('Com certificado');
  await page.goto('/eventos?semana=1');
  await expect(page.getByTestId('event-card').filter({ hasText: 'MEI na prática' })).toHaveCount(0);
});
