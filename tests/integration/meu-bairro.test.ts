import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 5, entrega 16: descoberta local (Meu bairro, Novo no seu bairro e o aviso semanal).
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const hoodId = async (slug: string) => (await admin.from('neighborhoods').select('id').eq('slug', slug).single()).data!.id as number;
const bairro = async (c: Client) => ((await c.rpc('feed_v5', { p_mode: 'bairro', p_city_slug: 'campo-grande-ms', p_limit: 50 })).data ?? []) as { id: string; author_id: string }[];

test('Meu bairro: do bairro, de quem mora e de quem atende lá; nada de outros bairros', async () => {
  const cliente = await signIn('cliente'); // mora no Amambaí
  const leitor = await signIn('leitor'); // mora no América
  const [clienteId, leitorId] = [await uid(cliente), await uid(leitor)];
  const carlosId = await uid(await signIn('prestador-carlos')); // atende no Amambaí
  const [amambai, america] = [await hoodId('amambai'), await hoodId('america')];
  const ids: string[] = [];
  const add = async (author: string, extra: Record<string, unknown>) => {
    const { data, error } = await admin.from('posts').insert({ author_id: author, kind: 'dia_a_dia', body: 'Publicação de teste do bairro.', ...extra }).select('id').single();
    assert.equal(error, null); ids.push(data!.id); return data!.id as string;
  };
  try {
    const noBairro = await add(leitorId, { neighborhood_id: amambai }); // de fora, mas marcada no Amambaí
    const deQuemMora = await add(clienteId, {}); // sem bairro marcado, mas a autora mora no Amambaí
    const outro = await add(leitorId, { neighborhood_id: america });
    const list = (await bairro(cliente)).map((p) => p.id);
    assert.ok(list.includes(noBairro), 'publicação marcada no bairro');
    assert.ok(list.includes(deQuemMora), 'de quem mora no bairro');
    assert.ok(!list.includes(outro), 'outro bairro fica de fora');
    const carlosTrabalho = (await admin.from('posts').select('id').eq('author_id', carlosId).eq('kind', 'trabalho').limit(1).single()).data!.id;
    assert.ok(list.includes(carlosTrabalho), 'trabalho de quem atende no bairro');
    // o leitor (América) vê a do América e não a do Amambaí
    const l = (await bairro(leitor)).map((p) => p.id);
    assert.ok(l.includes(outro) && !l.includes(deQuemMora));
    // bloqueio vale aqui também
    await admin.from('user_blocks').insert({ blocker_id: clienteId, blocked_id: leitorId });
    assert.ok(!(await bairro(cliente)).some((p) => p.author_id === leitorId));
    await admin.from('user_blocks').delete().eq('blocker_id', clienteId).eq('blocked_id', leitorId);
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', clienteId).eq('blocked_id', leitorId);
    await admin.from('posts').delete().in('id', ids);
  }
});

test('Novo no seu bairro: profissionais e lojas que chegaram, sem bloqueio; visitante sem conta não chama', async () => {
  const cliente = await signIn('cliente');
  const clienteId = await uid(cliente);
  const loja = (await admin.from('shops').select('id, owner_id').eq('slug', 'casa-e-obra-demo').single()).data!;
  const novo = async () => ((await cliente.rpc('new_in_hood', { p_days: 14, p_limit: 30 })).data ?? []) as { kind: string; id: string; slug: string | null }[];
  const list = await novo();
  assert.ok(list.some((n) => n.kind === 'loja' && n.slug === 'casa-e-obra-demo'), 'loja nova do bairro');
  assert.ok(list.some((n) => n.kind === 'profissional' && n.slug === 'carlos-demo'), 'profissional que atende no bairro');
  try {
    await admin.from('user_blocks').insert({ blocker_id: loja.owner_id, blocked_id: clienteId });
    assert.ok(!(await novo()).some((n) => n.id === loja.id), 'bloqueio esconde');
    await admin.from('user_blocks').delete().eq('blocker_id', loja.owner_id).eq('blocked_id', clienteId);
    // loja de outro bairro não entra
    assert.ok(!list.some((n) => n.slug === 'doces-da-bia-demo'), 'só do bairro');
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', loja.owner_id).eq('blocked_id', clienteId);
  }
  assert.ok((await anon().rpc('new_in_hood', {})).error);
});

test('aviso semanal: só o servidor manda, uma vez por semana, só para quem deixou ligado e só números', async () => {
  const cliente = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [clienteId, leitorId] = [await uid(cliente), await uid(leitor)];
  await admin.from('notifications').delete().eq('kind', 'bairro_semana');
  try {
    assert.ok((await cliente.rpc('send_hood_digest')).error, 'pessoa comum não dispara');
    assert.ok((await anon().rpc('send_hood_digest')).error);
    // a cliente desliga; o leitor deixa ligado
    assert.equal((await cliente.rpc('set_hood_digest_pref', { p_on: false })).error, null);
    assert.equal((await cliente.from('notification_prefs').select('hood_digest').eq('user_id', clienteId).single()).data!.hood_digest, false);
    const first = ((await admin.rpc('send_hood_digest')).data ?? []) as { user_id: string; hood: string; posts: number; pros: number }[];
    assert.ok(first.length > 0, 'alguém recebeu');
    assert.ok(!first.some((r) => r.user_id === clienteId), 'desligado não recebe');
    const n = (await admin.from('notifications').select('user_id, data, actor_id, post_id').eq('kind', 'bairro_semana')).data ?? [];
    assert.equal(n.length, first.length);
    for (const x of n) {
      assert.equal(x.actor_id, null); assert.equal(x.post_id, null);
      assert.deepEqual(Object.keys(x.data as object).sort(), ['events', 'hood', 'posts', 'pros', 'shops'], 'só números e o bairro');
    }
    // segunda vez na mesma semana: ninguém recebe de novo
    assert.equal(((await admin.rpc('send_hood_digest')).data ?? []).length, 0);
    // quem recebeu vê no próprio sino, e só o seu
    const leitorGot = first.some((r) => r.user_id === leitorId);
    const mine = (await leitor.from('notifications').select('user_id').eq('kind', 'bairro_semana')).data ?? [];
    assert.ok(mine.every((x) => x.user_id === leitorId));
    assert.equal(mine.length, leitorGot ? 1 : 0);
  } finally {
    await admin.from('notifications').delete().eq('kind', 'bairro_semana');
    await cliente.rpc('set_hood_digest_pref', { p_on: true });
  }
});
