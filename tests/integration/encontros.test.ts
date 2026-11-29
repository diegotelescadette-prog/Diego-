import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn, viewer } from './helpers.ts';

const reseed = () => execSync('npm run -s seed:demo', { stdio: 'ignore' });
before(reseed);
after(reseed);

const uid = async (c: Awaited<ReturnType<typeof signIn>>) => (await c.auth.getUser()).data.user!.id;
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
type Page = Record<string, unknown> & { other: Record<string, unknown> };

async function newMeeting(by: Awaited<ReturnType<typeof signIn>>, guest: string, extra: Record<string, unknown> = {}) {
  const { data: place } = await admin.from('safe_places').select('id').eq('active', true).limit(1).single();
  const r = await by.rpc('create_meeting', {
    p_guest: guest, p_kind: 'visita', p_title: 'Orçamento da pia', p_starts_at: inDays(2), p_duration: 60,
    p_mode: 'presencial', p_place_kind: 'publico', p_safe_place: place!.id, ...extra,
  });
  assert.equal(r.error, null, r.error?.message);
  return r.data as string;
}

test('marcar, responder, telefone mascarado até os dois aceitarem e remarcar', async () => {
  const cliente = await signIn('cliente');
  const carlos = await signIn('prestador-carlos');
  const leitor = await viewer();
  const cId = await uid(cliente);

  // locais: públicos para todos; endereço comercial só para quem foi conferido
  const places = (await carlos.rpc('meeting_places')).data as { commercial: string | null; public: { id: number }[] };
  assert.equal(places.commercial, null);
  assert.ok(places.public.length >= 3);
  const emp = (await (await signIn('empresa')).rpc('meeting_places')).data as { commercial: string | null };
  assert.match(emp.commercial ?? '', /Rua 14 de Julho/);

  // regras de criação
  assert.match((await leitor.rpc('create_meeting', { p_guest: cId, p_kind: 'reuniao', p_title: 'Oi', p_starts_at: inDays(1), p_duration: 60, p_mode: 'video', p_video_url: 'https://meet.example.com/a' })).error?.message ?? '', /not_allowed/, 'sem ligação no app não marca');
  const base = { p_guest: cId, p_kind: 'visita', p_title: 'Orçamento', p_duration: 60, p_mode: 'presencial', p_place_kind: 'combinado' };
  assert.match((await carlos.rpc('create_meeting', { ...base, p_starts_at: inMin(10), p_place: 'Rua das Flores, 10' })).error?.message ?? '', /invalid_time/);
  assert.match((await carlos.rpc('create_meeting', { ...base, p_starts_at: inDays(1), p_place: 'ab' })).error?.message ?? '', /invalid_place/);
  assert.match((await carlos.rpc('create_meeting', { ...base, p_starts_at: inDays(1), p_place_kind: 'comercial' })).error?.message ?? '', /invalid_place/, 'sem endereço conferido');
  assert.match((await carlos.rpc('create_meeting', { ...base, p_starts_at: inDays(1), p_place: 'Rua das Flores, 10', p_title: 'Seu idiota' })).error?.message ?? '', /blocked_word/);
  assert.match((await carlos.rpc('create_meeting', { ...base, p_starts_at: inDays(1), p_mode: 'video', p_video_url: 'http://x' })).error?.message ?? '', /invalid_video/);

  const id = await newMeeting(carlos, cId);
  const { data: n } = await cliente.from('notifications').select('data').eq('kind', 'encontro');
  assert.equal((n![0].data as { event: string }).event, 'convite');

  // só quem participa vê
  assert.equal((await leitor.rpc('meeting_page', { p_meeting: id })).data, null);
  assert.equal((await leitor.from('meetings').select('id').eq('id', id)).data!.length, 0);
  assert.ok((await cliente.from('meeting_participants').select('user_id')).error, 'a tabela não é lida direto');

  // quem recebeu responde
  assert.match((await carlos.rpc('respond_meeting', { p_meeting: id, p_accept: true })).error?.message ?? '', /invalid_status/);
  assert.equal((await cliente.rpc('respond_meeting', { p_meeting: id, p_accept: true })).data, 'confirmada');

  // telefone mascarado até os dois aceitarem
  let page = (await cliente.rpc('meeting_page', { p_meeting: id })).data as Page;
  assert.equal(page.phone, null);
  assert.match(String(page.phone_last2), /^\d{2}$/);
  assert.equal((await cliente.rpc('set_meeting_phone', { p_meeting: id, p_share: true })).error, null);
  assert.equal(((await cliente.rpc('meeting_page', { p_meeting: id })).data as Page).phone, null, 'só um aceitou');
  await carlos.rpc('set_meeting_phone', { p_meeting: id, p_share: true });
  page = (await cliente.rpc('meeting_page', { p_meeting: id })).data as Page;
  assert.match(String(page.phone), /^\d{10,11}$/);
  assert.equal(page.place_kind, 'publico');

  // remarcar volta para a outra pessoa aceitar
  assert.equal((await cliente.rpc('reschedule_meeting', { p_meeting: id, p_starts_at: inDays(3), p_reason: 'Vou viajar' })).error, null);
  page = (await carlos.rpc('meeting_page', { p_meeting: id })).data as Page;
  assert.equal(page.status, 'proposta');
  assert.equal(page.awaiting_me, true);
  assert.equal((await carlos.rpc('respond_meeting', { p_meeting: id, p_accept: true })).data, 'confirmada');
  const list = (await cliente.rpc('my_meetings')).data as { id: string; other_name: string }[];
  assert.ok(list.some((m) => m.id === id && /Carlos/.test(m.other_name)));
});

test('segurança: check-in, link para alguém de confiança, botão de ajuda, lembretes, faltas e cancelamento', async () => {
  const cliente = await signIn('cliente');
  const carlos = await signIn('prestador-carlos');
  const adm = await signIn('admin');
  const cId = await uid(cliente); const kId = await uid(carlos);
  const id = await newMeeting(carlos, cId);
  assert.match((await cliente.rpc('meeting_checkin', { p_meeting: id })).error?.message ?? '', /invalid_time/, 'só depois de confirmado');
  await cliente.rpc('respond_meeting', { p_meeting: id, p_accept: true });
  assert.match((await cliente.rpc('meeting_checkin', { p_meeting: id })).error?.message ?? '', /invalid_time/, 'cedo demais');

  // lembretes: 24 h e depois 1 h antes, uma vez cada
  await admin.from('meetings').update({ starts_at: inMin(180) }).eq('id', id);
  assert.equal((await cliente.rpc('due_reminders')).data, 1);
  assert.equal((await cliente.rpc('due_reminders')).data, 0);
  await admin.from('meetings').update({ starts_at: inMin(20) }).eq('id', id);
  assert.equal((await cliente.rpc('due_reminders')).data, 1);
  assert.equal((await cliente.rpc('due_reminders')).data, 0);
  const events = ((await cliente.from('notifications').select('data').eq('kind', 'encontro')).data ?? []).map((x) => (x.data as { event: string }).event);
  assert.ok(events.includes('lembrete_24h') && events.includes('lembrete_1h'));

  // check-in avisa a outra pessoa
  assert.ok((await cliente.rpc('meeting_checkin', { p_meeting: id })).data);
  const { data: arr } = await carlos.from('notifications').select('data').eq('kind', 'encontro');
  assert.ok(arr!.some((x) => (x.data as { event: string }).event === 'chegou'));

  // link para alguém de confiança: abre sem conta, mostra a chegada; link errado não mostra nada
  const token = (await cliente.rpc('meeting_share', { p_meeting: id })).data as string;
  assert.match(token, /^[0-9a-f]{36}$/);
  assert.equal((await cliente.rpc('meeting_share', { p_meeting: id })).data, token, 'o mesmo link');
  let shared = (await anon().rpc('shared_meeting', { p_token: token })).data as Record<string, unknown>;
  assert.match(String(shared.other), /Carlos/);
  assert.ok(shared.checkin_at);
  assert.equal(shared.help_at, null);
  assert.ok(!JSON.stringify(shared).match(/\d{10,11}/), 'sem telefone');
  assert.equal((await anon().rpc('shared_meeting', { p_token: '0'.repeat(36) })).data, null);
  assert.equal(((await carlos.rpc('meeting_page', { p_meeting: id })).data as Page).share_token, null, 'o link é de cada um');

  // botão de ajuda: a equipe vê, e quem acompanha também
  assert.equal((await cliente.rpc('meeting_help', { p_meeting: id, p_note: 'Ele chegou alterado' })).error, null);
  shared = (await anon().rpc('shared_meeting', { p_token: token })).data as Record<string, unknown>;
  assert.ok(shared.help_at);
  assert.deepEqual((await cliente.rpc('admin_meeting_alerts')).data, []);
  const alerts = (await adm.rpc('admin_meeting_alerts')).data as { id: number; note: string; phone: string }[];
  assert.equal(alerts[0].note, 'Ele chegou alterado');
  assert.match(alerts[0].phone, /^\d{10,11}$/);
  assert.equal((await adm.rpc('admin_resolve_meeting_alert', { p_alert: alerts[0].id, p_note: 'Liguei, está tudo bem' })).error, null);
  assert.equal(((await adm.rpc('admin_meeting_alerts')).data as unknown[]).length, 0);

  // falta: só quem chegou, depois de 15 minutos, e se o outro não fez check-in
  assert.match((await cliente.rpc('report_no_show', { p_meeting: id })).error?.message ?? '', /invalid_status/);
  await admin.from('meetings').update({ starts_at: inMin(-20) }).eq('id', id);
  assert.match((await carlos.rpc('report_no_show', { p_meeting: id })).error?.message ?? '', /invalid_status/, 'quem não chegou não avisa');
  assert.equal((await cliente.rpc('report_no_show', { p_meeting: id })).error, null);
  assert.equal(((await cliente.rpc('member_card', { p_user: kId })).data as { absences: number }).absences, 1);
  assert.equal((await cliente.rpc('meeting_checkin', { p_meeting: id, p_out: true })).error, null);
  shared = (await anon().rpc('shared_meeting', { p_token: token })).data as Record<string, unknown>;
  assert.ok(shared.checkout_at);
  await cliente.rpc('meeting_share', { p_meeting: id, p_on: false });
  assert.equal((await anon().rpc('shared_meeting', { p_token: token })).data, null, 'link desligado');
  // a equipe anula um aviso de falta injusto
  const ns = (await adm.rpc('admin_no_shows')).data as { meeting: string; reporter: string }[];
  assert.equal(ns.length, 1);
  assert.equal((await adm.rpc('admin_void_no_show', { p_meeting: ns[0].meeting, p_reporter: ns[0].reporter, p_note: 'Combinaram por telefone' })).error, null);
  assert.equal(((await cliente.rpc('member_card', { p_user: kId })).data as { absences: number }).absences, 0);

  // cancelar pede motivo; em cima da hora conta como falta
  const late = await newMeeting(carlos, cId);
  await cliente.rpc('respond_meeting', { p_meeting: late, p_accept: true });
  await admin.from('meetings').update({ starts_at: inMin(60) }).eq('id', late);
  assert.match((await cliente.rpc('cancel_meeting', { p_meeting: late, p_reason: 'x' })).error?.message ?? '', /invalid_reason/);
  assert.equal((await cliente.rpc('cancel_meeting', { p_meeting: late, p_reason: 'Imprevisto no trabalho' })).error, null);
  assert.equal(((await carlos.rpc('member_card', { p_user: cId })).data as { absences: number }).absences, 1);
  const cancelled = (await carlos.rpc('meeting_page', { p_meeting: late })).data as Page;
  assert.equal(cancelled.status, 'cancelada');
  assert.equal(cancelled.cancel_reason, 'Imprevisto no trabalho');
  const early = await newMeeting(carlos, cId);
  assert.equal((await carlos.rpc('cancel_meeting', { p_meeting: early, p_reason: 'Mudou o serviço' })).error, null);
  assert.equal(((await cliente.rpc('member_card', { p_user: kId })).data as { absences: number }).absences, 0, 'com antecedência não conta');
});

test('entrevistas viram encontros com os mesmos recursos; o encontro de demonstração usa o endereço conferido', async () => {
  const candidata = await signIn('candidata');
  const empresa = await signIn('empresa');
  const lojista = await signIn('lojista');
  const { data: job } = await admin.from('jobs').select('id').eq('title', 'Eletricista para obra (demo)').single();
  const { data: appId } = await candidata.rpc('apply_with_resume', { p_job: job!.id });
  const inv = await empresa.rpc('invite_interview', { p_application: appId, p_starts_at: inDays(2), p_mode: 'presencial', p_place: 'Rua 14 de Julho, 2000, sala 5', p_video_url: null });
  assert.equal(inv.error, null, inv.error?.message);
  const { data: m } = await candidata.from('meetings').select('id, kind, title, status, place_kind').eq('interview_id', inv.data).single();
  assert.equal(m!.kind, 'entrevista');
  assert.match(m!.title, /Entrevista: Eletricista/);
  assert.equal(m!.place_kind, 'comercial', 'endereço igual ao conferido');
  // responder pelo encontro responde a entrevista
  assert.equal((await candidata.rpc('respond_meeting', { p_meeting: m!.id, p_accept: true })).data, 'confirmada');
  assert.equal((await empresa.from('interviews').select('status').eq('id', inv.data).single()).data!.status, 'confirmada');
  assert.match((await candidata.rpc('reschedule_meeting', { p_meeting: m!.id, p_starts_at: inDays(4) })).error?.message ?? '', /use_interview/);
  const page = (await candidata.rpc('meeting_page', { p_meeting: m!.id })).data as Page;
  assert.equal((page.interview as { job: string }).job, job!.id);
  assert.equal(page.place_verified, true);
  assert.equal((page.other as { verified: boolean }).verified, true);
  assert.equal((await candidata.rpc('cancel_meeting', { p_meeting: m!.id, p_reason: 'Consegui outra vaga' })).error, null);
  assert.equal((await empresa.from('interviews').select('status').eq('id', inv.data).single()).data!.status, 'cancelada');

  const demo = (await lojista.rpc('my_meetings')).data as { id: string; status: string; place: string }[];
  assert.equal(demo.length, 1);
  assert.equal(demo[0].status, 'confirmada');
  assert.match(demo[0].place, /Rua 14 de Julho/);
});
