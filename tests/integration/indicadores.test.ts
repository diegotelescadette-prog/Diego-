import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 5, entrega 17: indicadores de engajamento (Seu desempenho e números da rede para a equipe).
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
type Perf = { days: number; has_shop: boolean; metrics: Record<string, { now: number; prev: number }>; top: { id: string; body: string; kind: string; n: number }[] };
const KEYS = ['comentarios', 'compartilhamentos', 'conexoes', 'reacoes', 'salvos', 'seguidores', 'visitas_loja', 'visitas_perfil', 'whatsapp'];
/** A função só manda os números que existem; o que falta é zero (como faz a página). */
const read = (data: unknown): Perf => {
  const p = data as Perf;
  for (const k of Object.keys(p.metrics)) assert.ok(KEYS.includes(k), k);
  return { ...p, metrics: Object.fromEntries(KEYS.map((k) => [k, { now: Number(p.metrics[k]?.now ?? 0), prev: Number(p.metrics[k]?.prev ?? 0) }])) };
};

test('visitas: uma por pessoa por dia, nunca a própria nem de bloqueado; ninguém lê quem visitou', async () => {
  const carlos = await signIn('prestador-carlos');
  const cliente = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [carlosId, clienteId, leitorId] = [await uid(carlos), await uid(cliente), await uid(leitor)];
  await admin.from('profile_visits').delete().eq('owner_id', carlosId);
  try {
    const perf = async () => read((await carlos.rpc('my_performance', { p_days: 7 })).data);
    const before = (await perf()).metrics.visitas_perfil.now;
    assert.equal(before, 0);
    assert.equal((await cliente.rpc('record_visit', { p_owner: carlosId, p_kind: 'perfil' })).error, null);
    await cliente.rpc('record_visit', { p_owner: carlosId, p_kind: 'perfil' }); // mesma pessoa, mesmo dia
    await carlos.rpc('record_visit', { p_owner: carlosId, p_kind: 'perfil' }); // a própria
    await admin.from('user_blocks').insert({ blocker_id: carlosId, blocked_id: leitorId });
    await leitor.rpc('record_visit', { p_owner: carlosId, p_kind: 'perfil' }); // bloqueado
    assert.ok((await anon().rpc('record_visit', { p_owner: carlosId, p_kind: 'perfil' })).error, 'sem conta não chama');
    const p = await perf();
    assert.equal(p.metrics.visitas_perfil.now, 1);
    assert.equal(p.days, 7);
    // só números: nada que identifique quem visitou
    assert.ok(!JSON.stringify(p).includes(clienteId));
    // a tabela é fechada para todo mundo, inclusive para quem foi visitado e quem visitou
    for (const c of [carlos, cliente]) {
      const r = await c.from('profile_visits').select('*');
      assert.ok(r.error || !r.data?.length, 'profile_visits não é legível');
      const a = await c.from('activity_days').select('*');
      assert.ok(a.error || !a.data?.length, 'activity_days não é legível');
    }
    assert.ok((await cliente.from('profile_visits').insert({ owner_id: carlosId, visitor_id: clienteId, kind: 'perfil' })).error, 'não escreve direto');
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', carlosId).eq('blocked_id', leitorId);
    await admin.from('profile_visits').delete().eq('owner_id', carlosId);
  }
});

test('Seu desempenho: interações nas publicações, seguidores e WhatsApp, em 7 e 30 dias; sem conta não chama', async () => {
  const carlos = await signIn('prestador-carlos');
  const cliente = await signIn('cliente');
  const [carlosId, clienteId] = [await uid(carlos), await uid(cliente)];
  const post = (await admin.from('posts').select('id').eq('author_id', carlosId).limit(1).single()).data!.id as string;
  const perf = async (d: number) => read((await carlos.rpc('my_performance', { p_days: d })).data);
  const base = await perf(7);
  const ev = (await admin.from('usage_events').insert({ kind: 'contato_geral', owner_id: carlosId }).select('id').single()).data!;
  const old = (await admin.from('usage_events').insert({ kind: 'contato_geral', owner_id: carlosId, created_at: new Date(Date.now() - 10 * 864e5).toISOString() }).select('id').single()).data!;
  const { data: c, error } = await admin.from('post_comments').insert({ post_id: post, author_id: clienteId, body: 'Comentário de teste do desempenho.' }).select('id').single();
  assert.equal(error, null);
  try {
    const p7 = await perf(7);
    assert.equal(p7.metrics.whatsapp.now, base.metrics.whatsapp.now + 1);
    assert.equal(p7.metrics.whatsapp.prev, base.metrics.whatsapp.prev + 1, 'o de 10 dias atrás vai para a semana anterior');
    assert.equal(p7.metrics.comentarios.now, base.metrics.comentarios.now + 1);
    assert.ok(p7.top.some((t) => t.id === post), 'a publicação aparece entre as que mais engajaram');
    const p30 = await perf(30);
    assert.equal(p30.days, 30);
    assert.ok(p30.metrics.whatsapp.now >= p7.metrics.whatsapp.now + 1);
  } finally {
    await admin.from('usage_events').delete().in('id', [ev.id, old.id]);
    await admin.from('post_comments').delete().eq('id', c!.id);
  }
  assert.ok((await anon().rpc('my_performance', { p_days: 7 })).error);
});

test('números da rede: só administradores, só agregados; dia de uso conta uma vez; limpeza só pelo servidor', async () => {
  const dono = await signIn('admin');
  const cliente = await signIn('cliente');
  const clienteId = await uid(cliente);
  assert.equal((await cliente.rpc('record_activity')).error, null);
  await cliente.rpc('record_activity');
  const { count } = await admin.from('activity_days').select('*', { count: 'exact', head: true }).eq('user_id', clienteId);
  assert.equal(count, 1, 'uma linha por pessoa por dia');
  assert.ok((await anon().rpc('record_activity')).error);

  assert.ok((await cliente.rpc('admin_engagement')).error, 'pessoa comum não vê');
  assert.ok((await anon().rpc('admin_engagement')).error);
  const { data, error } = await dono.rpc('admin_engagement');
  assert.equal(error, null);
  const e = data as { dau: number; wau: number; mau: number; retention: number | null; days: { day: string; active: number; posts: number; interactions: number }[]; groups: { name: string; posts: number }[]; hoods: { name: string; posts: number }[] };
  assert.ok(e.dau >= 1 && e.dau <= e.wau && e.wau <= e.mau);
  assert.equal(e.days.length, 14);
  assert.ok(!JSON.stringify(e).includes(clienteId), 'nenhum id de pessoa');

  // limpeza de 13 meses: só o servidor chama
  await admin.from('activity_days').insert({ user_id: clienteId, day: '2020-01-01' });
  assert.ok((await cliente.rpc('purge_activity')).error);
  assert.equal((await admin.rpc('purge_activity')).error, null);
  const { count: velho } = await admin.from('activity_days').select('*', { count: 'exact', head: true }).eq('user_id', clienteId).eq('day', '2020-01-01');
  assert.equal(velho, 0);
});
