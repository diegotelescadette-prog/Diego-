import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn, viewer } from './helpers.ts';

const reseed = () => execSync('npm run -s seed:demo', { stdio: 'ignore' });
before(reseed);
after(reseed);

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const base = {
  p_id: null, p_kind: 'palestra', p_title: 'Finanças para quem é MEI', p_about: 'Como separar as contas da casa e do negócio, com exemplos.',
  p_speaker: 'Ana Contadora', p_starts_at: inHours(48), p_ends_at: inHours(50), p_mode: 'online', p_place: null, p_neighborhood: null,
  p_online_url: 'https://meet.example.com/mei', p_capacity: 2, p_price_cents: 0, p_certificate: true,
};
type Page = Record<string, unknown> & { registration: { code: string; status: string; checked_in_at: string | null } | null };

test('evento: só quem é verificado cria; a equipe aprova antes de ir ao ar', async () => {
  const leitor = await viewer();
  const empresa = await signIn('empresa');
  const adm = await signIn('admin');
  assert.match((await leitor.rpc('save_event', base)).error?.message ?? '', /not_verified/);
  assert.match((await empresa.rpc('save_event', { ...base, p_starts_at: inHours(1) })).error?.message ?? '', /invalid_time/);
  assert.match((await empresa.rpc('save_event', { ...base, p_ends_at: inHours(47) })).error?.message ?? '', /invalid_end/);
  assert.match((await empresa.rpc('save_event', { ...base, p_title: 'Curso de idiota' })).error?.message ?? '', /blocked_word/);
  assert.match((await empresa.rpc('save_event', { ...base, p_mode: 'presencial' })).error?.message ?? '', /invalid_place/);
  const { data: id, error } = await empresa.rpc('save_event', base);
  assert.equal(error, null, error?.message);

  // pendente: ninguém de fora vê
  assert.equal((await leitor.rpc('event_page', { p_event: id })).data, null);
  assert.ok(!((await leitor.rpc('event_list')).data as { id: string }[]).some((e) => e.id === id));
  assert.match((await leitor.rpc('register_event', { p_event: id })).error?.message ?? '', /invalid_status/);
  // o link da transmissão não sai pela tabela
  assert.ok((await empresa.from('events').select('online_url').eq('id', id)).error);

  // recusar pede motivo; editar volta para a fila; aprovar publica e avisa
  assert.match((await adm.rpc('admin_review_event', { p_event: id, p_approve: false })).error?.message ?? '', /invalid_reason/);
  assert.equal((await adm.rpc('admin_review_event', { p_event: id, p_approve: false, p_note: 'Falta o nome completo da palestrante' })).error, null);
  assert.equal(((await empresa.rpc('event_page', { p_event: id })).data as Page).review_note, 'Falta o nome completo da palestrante');
  assert.equal((await empresa.rpc('save_event', { ...base, p_id: id, p_speaker: 'Ana Souza, contadora' })).error, null);
  assert.equal(((await empresa.rpc('event_page', { p_event: id })).data as Page).status, 'pendente');
  const pending = ((await adm.rpc('admin_events')).data as { pending: { id: string }[] }).pending;
  assert.ok(pending.some((e) => e.id === id));
  assert.deepEqual((await leitor.rpc('admin_events')).data, {});
  assert.equal((await adm.rpc('admin_review_event', { p_event: id, p_approve: true })).error, null);
  const { data: n } = await empresa.from('notifications').select('data').eq('kind', 'evento');
  assert.ok(n!.some((x) => (x.data as { event: string }).event === 'aprovado'));
  const list = (await leitor.rpc('event_list', { p_q: 'financas' })).data as { id: string; organizer_verified: boolean; taken: number }[];
  assert.equal(list[0].id, id);
  assert.equal(list[0].organizer_verified, true);
});

test('inscrição: ingresso com código, lotação, link só para inscritos, check-in, avaliação e certificado', async () => {
  const leitor = await viewer();
  const cliente = await signIn('cliente');
  const lojista = await signIn('lojista');
  const empresa = await signIn('empresa');
  const adm = await signIn('admin');
  const { data: id } = await empresa.rpc('save_event', base);
  await adm.rpc('admin_review_event', { p_event: id, p_approve: true });

  assert.equal(((await leitor.rpc('event_page', { p_event: id })).data as Page).online_url, null, 'antes de se inscrever');
  assert.match((await empresa.rpc('register_event', { p_event: id })).error?.message ?? '', /own_event/);
  const code = (await leitor.rpc('register_event', { p_event: id })).data as string;
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal((await leitor.rpc('register_event', { p_event: id })).data, code, 'repetir não duplica');
  assert.equal(((await leitor.rpc('event_page', { p_event: id })).data as Page).online_url, 'https://meet.example.com/mei');
  await cliente.rpc('register_event', { p_event: id });
  assert.match((await lojista.rpc('register_event', { p_event: id })).error?.message ?? '', /sold_out/, 'lotado (2 vagas)');
  // cancelar libera a vaga
  assert.equal((await cliente.rpc('cancel_registration', { p_event: id })).error, null);
  assert.equal((await lojista.rpc('register_event', { p_event: id })).error, null);

  // lista de presença e check-in: só o organizador, só perto do horário
  assert.equal(((await leitor.rpc('event_attendees', { p_event: id })).data as unknown[]).length, 0);
  assert.equal(((await empresa.rpc('event_attendees', { p_event: id })).data as unknown[]).length, 2);
  assert.match((await empresa.rpc('checkin_ticket', { p_event: id, p_code: code })).error?.message ?? '', /invalid_time/);
  await admin.from('events').update({ starts_at: inHours(-0.5), ends_at: inHours(1) }).eq('id', id);
  assert.match((await leitor.rpc('checkin_ticket', { p_event: id, p_code: code })).error?.message ?? '', /not_allowed/);
  assert.match((await empresa.rpc('checkin_ticket', { p_event: id, p_code: 'AAAAAAAA' })).error?.message ?? '', /invalid_ticket/);
  const look = (await empresa.rpc('ticket_lookup', { p_event: id, p_code: code.toLowerCase().slice(0, 4) + '-' + code.slice(4).toLowerCase() })).data as { name: string };
  assert.match(look.name, /Léo/);
  const ok = (await empresa.rpc('checkin_ticket', { p_event: id, p_code: code })).data as { already: boolean; name: string };
  assert.equal(ok.already, false);
  assert.equal(((await empresa.rpc('checkin_ticket', { p_event: id, p_code: code })).data as { already: boolean }).already, true);

  // avaliação só de quem esteve presente
  assert.match((await lojista.rpc('rate_event', { p_event: id, p_rating: 5 })).error?.message ?? '', /invalid_status/);
  assert.match((await leitor.rpc('rate_event', { p_event: id, p_rating: 9 })).error?.message ?? '', /invalid_rating/);
  assert.equal((await leitor.rpc('rate_event', { p_event: id, p_rating: 5, p_comment: 'Muito útil!' })).error, null);
  assert.equal(((await cliente.rpc('event_page', { p_event: id })).data as Page).rating_avg, 5);

  // certificado: depois do fim, para quem esteve presente; validação pública pelo código
  assert.equal((await leitor.rpc('certificate_data', { p_event: id })).data, null, 'antes do fim');
  await admin.from('events').update({ starts_at: inHours(-3), ends_at: inHours(-1) }).eq('id', id);
  const cert = (await leitor.rpc('certificate_data', { p_event: id })).data as { name: string; code: string };
  assert.match(cert.name, /Demonstração/, 'nome completo do cadastro');
  assert.equal((await lojista.rpc('certificate_data', { p_event: id })).data, null, 'não esteve presente');
  const v = (await anon().rpc('verify_certificate', { p_code: code })).data as { title: string; name: string };
  assert.equal(v.title, 'Finanças para quem é MEI');
  assert.ok(!('code' in v));
  assert.equal((await anon().rpc('verify_certificate', { p_code: 'ZZZZZZZZ' })).data, null);
  const past = (await leitor.rpc('my_events', { p_past: true })).data as { id: string; checked_in: boolean }[];
  assert.ok(past.some((e) => e.id === id && e.checked_in));
});

test('evento: cancelamento avisa inscritos; denúncia leva a equipe a tirar do ar; lembrete 24 h antes', async () => {
  const leitor = await viewer();
  const cliente = await signIn('cliente');
  const empresa = await signIn('empresa');
  const adm = await signIn('admin');
  const mk = async () => {
    const { data } = await empresa.rpc('save_event', { ...base, p_capacity: 50 });
    await adm.rpc('admin_review_event', { p_event: data, p_approve: true });
    return data as string;
  };
  const a = await mk();
  await cliente.rpc('register_event', { p_event: a });
  await admin.from('events').update({ starts_at: inHours(5), ends_at: inHours(6) }).eq('id', a);
  assert.equal((await cliente.rpc('due_reminders')).data, 1);
  assert.equal((await cliente.rpc('due_reminders')).data, 0);
  assert.match((await empresa.rpc('cancel_event', { p_event: a, p_reason: 'x' })).error?.message ?? '', /invalid_reason/);
  assert.equal((await empresa.rpc('cancel_event', { p_event: a, p_reason: 'Palestrante adoeceu' })).error, null);
  const ev = ((await cliente.from('notifications').select('data').eq('kind', 'evento')).data ?? []).map((x) => (x.data as { event: string }).event);
  assert.ok(ev.includes('lembrete') && ev.includes('cancelado'));

  const b = await mk();
  await leitor.rpc('register_event', { p_event: b });
  assert.match((await empresa.rpc('report_event', { p_event: b, p_reason: 'golpe' })).error?.message ?? '', /not_allowed/, 'não denuncia o próprio');
  assert.equal((await cliente.rpc('report_event', { p_event: b, p_reason: 'cobranca', p_note: 'Pediram Pix para garantir a vaga' })).error, null);
  const rep = ((await adm.rpc('admin_events')).data as { reports: { id: number; event: string }[] }).reports.find((r) => r.event === b)!;
  assert.equal((await adm.rpc('admin_resolve_event_report', { p_report: rep.id, p_remove: true, p_note: 'Cobrança fora do combinado' })).error, null);
  assert.equal(((await leitor.rpc('event_page', { p_event: b })).data as Page).status, 'cancelado');
  // a oficina de demonstração já aconteceu e a cliente esteve lá
  const { data: demo } = await admin.from('events').select('id').eq('title', 'Atendimento ao cliente pelo WhatsApp (demo)').single();
  const page = (await cliente.rpc('event_page', { p_event: demo!.id })).data as Page;
  assert.equal(page.certificate_ready, true);
  assert.equal(page.can_rate, true);
});
