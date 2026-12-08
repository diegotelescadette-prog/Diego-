import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// Busca de pessoas e lojas pelo nome, e a lista de seguidores / seguindo.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
type P = { user_id: string; name: string; provider_slug: string | null };

test('busca de pessoas: nome sem acento, selo só para verificado, sem dados privados, bloqueio e visitante', async () => {
  const leitor = await signIn('leitor');
  const [leitorId, clienteId] = await Promise.all([uid(leitor), uid(await signIn('cliente'))]);
  const find = async (c: Client, q: string) => ((await c.rpc('search_people', { p_q: q })).data ?? []) as P[];
  const bia = await find(leitor, 'BIA');
  assert.ok(bia.some((p) => p.name.startsWith('Bia Faxina') && p.provider_slug === 'bia-demo'), 'profissional verificado leva ao perfil');
  assert.ok(bia.some((p) => p.name.startsWith('Bia Lojista') && p.provider_slug === null), 'pessoa comum também aparece');
  for (const p of bia) for (const k of Object.keys(p)) assert.ok(!/phone|email|cpf|whats|full_name/i.test(k), `sem campo privado: ${k}`);
  const sergio = await find(leitor, 'sergio');
  assert.ok(sergio.length >= 1 && sergio.every((p) => p.provider_slug === null), 'suspenso não aparece como profissional');
  assert.equal((await find(leitor, 'a')).length, 0, 'mínimo de 2 letras');
  assert.ok(!(await find(leitor, 'leo leitor')).some((p) => p.user_id === leitorId), 'nunca a própria conta');
  const ana = (await find(leitor, 'ana cliente'))[0];
  assert.equal(ana?.user_id, clienteId);
  await admin.from('user_blocks').insert({ blocker_id: clienteId, blocked_id: leitorId });
  try {
    assert.ok(!(await find(leitor, 'ana cliente')).some((p) => p.user_id === clienteId), 'bloqueio esconde');
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', clienteId).eq('blocked_id', leitorId);
  }
  assert.ok((await anon().rpc('search_people', { p_q: 'bia' })).error, 'visitante sem conta não busca pessoas');
  const shops = ((await leitor.rpc('search_shops', { p_q: 'doces' })).data ?? []) as { name: string }[];
  assert.ok(shops.some((s) => s.name.startsWith('Doces da Bia')), 'loja pelo nome');
});

test('seguidores: quem segue o perfil e a loja aparece só para o dono; seguindo lista profissionais e lojas', async () => {
  const [leitor, lojista, cliente] = await Promise.all([signIn('leitor'), signIn('lojista'), signIn('cliente')]);
  const leitorId = await uid(leitor);
  const carlos = await signIn('prestador-carlos');
  const carlosId = await uid(carlos);
  assert.equal((await leitor.from('provider_follows').insert({ follower_id: leitorId, provider_id: carlosId })).error, null);
  try {
    const mine = ((await carlos.rpc('my_followers')).data ?? []) as { user_id: string; via: string }[];
    assert.deepEqual(mine.map((f) => [f.user_id, f.via]), [[leitorId, 'perfil']]);
    const shopF = ((await lojista.rpc('my_followers')).data ?? []) as { user_id: string; via: string }[];
    assert.ok(shopF.some((f) => f.user_id === leitorId && f.via === 'loja'), 'seguidor da loja');
    assert.ok(!(((await cliente.rpc('my_followers')).data ?? []) as { user_id: string }[]).some((f) => f.user_id === leitorId), 'cada um vê só os seus');
    const following = ((await leitor.rpc('my_following')).data ?? []) as { kind: string; id: string }[];
    assert.ok(following.some((f) => f.kind === 'profissional' && f.id === carlosId));
    assert.ok(following.some((f) => f.kind === 'loja'));
    assert.ok((await anon().rpc('my_followers')).error, 'visitante não chama');
  } finally {
    await admin.from('provider_follows').delete().eq('follower_id', leitorId).eq('provider_id', carlosId);
  }
});
