import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 4, entrega 13: Descobrir (pessoas para conhecer e empresas locais).
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
type Person = { user_id: string; name: string; reason: string };
type Shop = { id: string; slug: string; followers: number };

test('pessoas para conhecer: sem a própria conta, sem conexões, sem bloqueio e sem dado privado', async () => {
  const leitor = await signIn('leitor');
  const cliente = await signIn('cliente');
  const [leitorId, clienteId] = [await uid(leitor), await uid(cliente)];
  const people = async () => ((await leitor.rpc('discover_people', { p_limit: 24 })).data ?? []) as Person[];
  let list = await people();
  assert.ok(list.length > 0, 'tem sugestões');
  assert.ok(!list.some((p) => p.user_id === leitorId), 'não sugere a si mesmo');
  for (const p of list) for (const k of Object.keys(p)) assert.ok(!/phone|email|cpf|whats/i.test(k), `sem campo privado: ${k}`);
  assert.ok(list.some((p) => p.user_id === clienteId), 'cliente aparece antes da conexão');
  await admin.from('connections').delete().or(`and(requester_id.eq.${leitorId},addressee_id.eq.${clienteId}),and(requester_id.eq.${clienteId},addressee_id.eq.${leitorId})`);
  try {
    // pedido pendente ou conexão: sai da lista
    await admin.from('connections').insert({ requester_id: leitorId, addressee_id: clienteId, status: 'pendente' });
    assert.ok(!(await people()).some((p) => p.user_id === clienteId), 'pedido pendente some');
    await admin.from('connections').delete().eq('requester_id', leitorId).eq('addressee_id', clienteId);
    // bloqueio, dos dois lados
    await admin.from('user_blocks').insert({ blocker_id: clienteId, blocked_id: leitorId });
    assert.ok(!(await people()).some((p) => p.user_id === clienteId), 'bloqueio some');
    await admin.from('user_blocks').delete().eq('blocker_id', clienteId).eq('blocked_id', leitorId);
    // filtro de bairro: só quem mora no bairro
    const hood = (await admin.from('member_accounts').select('neighborhood_id').eq('user_id', clienteId).single()).data!.neighborhood_id as number;
    list = ((await leitor.rpc('discover_people', { p_neighborhood: hood, p_limit: 24 })).data ?? []) as Person[];
    assert.ok(list.some((p) => p.user_id === clienteId));
    const hoods = (await admin.from('member_accounts').select('user_id, neighborhood_id').in('user_id', list.map((p) => p.user_id))).data ?? [];
    assert.ok(hoods.every((h) => h.neighborhood_id === hood), 'só do bairro');
    // sem conta não chama
    assert.ok((await anon().rpc('discover_people', {})).error);
  } finally {
    await admin.from('connections').delete().eq('requester_id', leitorId).eq('addressee_id', clienteId);
    await admin.from('user_blocks').delete().eq('blocker_id', clienteId).eq('blocked_id', leitorId);
  }
});

test('empresas locais: só ativas, filtro de bairro, bloqueio esconde, visitante sem conta não chama', async () => {
  const leitor = await signIn('leitor');
  const leitorId = await uid(leitor);
  const shops = async (hood?: number) => ((await leitor.rpc('discover_shops', hood ? { p_neighborhood: hood } : {})).data ?? []) as Shop[];
  const doces = (await admin.from('shops').select('id, owner_id, neighborhood_id').eq('slug', 'doces-da-bia-demo').single()).data!;
  const all = await shops();
  assert.ok(all.some((s) => s.slug === 'doces-da-bia-demo'));
  assert.ok(Number(all.find((s) => s.slug === 'doces-da-bia-demo')!.followers) >= 1, 'conta seguidores');
  const only = await shops(doces.neighborhood_id);
  assert.ok(only.length > 0 && only.every((s) => s.slug === 'doces-da-bia-demo' || s.id !== doces.id));
  assert.ok(!only.some((s) => s.slug === 'casa-e-obra-demo'), 'outra loja de outro bairro fica de fora');
  try {
    await admin.from('user_blocks').insert({ blocker_id: doces.owner_id, blocked_id: leitorId });
    assert.ok(!(await shops()).some((s) => s.id === doces.id), 'bloqueio esconde a loja');
    await admin.from('user_blocks').delete().eq('blocker_id', doces.owner_id).eq('blocked_id', leitorId);
    await admin.from('shops').update({ status: 'pausada' }).eq('id', doces.id);
    assert.ok(!(await shops()).some((s) => s.id === doces.id), 'loja pausada não aparece');
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', doces.owner_id).eq('blocked_id', leitorId);
    await admin.from('shops').update({ status: 'ativa' }).eq('id', doces.id);
  }
  assert.ok((await anon().rpc('discover_shops', {})).error);
});
