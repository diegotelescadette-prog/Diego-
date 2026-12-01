import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 5, entrega 14: feed que aprende (interesses, variedade, "Não quero ver isso" e "por que estou vendo isto").
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
type Row = { id: string; author_id: string; score: number; category_slug: string | null };
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const feed = async (c: Client, mode: string, extra: Record<string, unknown> = {}) =>
  ((await c.rpc('feed_v5', { p_mode: mode, p_city_slug: 'campo-grande-ms', p_limit: 50, ...extra })).data ?? []) as Row[];

test('"Não quero ver isso": some do Para você e do Recentes; "mostrar menos" vale 30 dias e não vale no Seguindo', async () => {
  const leitor = await signIn('leitor');
  const cliente = await signIn('cliente');
  const leitorId = await uid(leitor);
  const lojista = await signIn('lojista');
  const lojistaId = await uid(lojista);
  const { data: mine } = await lojista.from('posts').insert({ author_id: lojistaId, kind: 'dia_a_dia', body: 'Bom dia, vizinhança! Teste do feed que aprende.' }).select('id').single();
  const { data: other } = await lojista.from('posts').insert({ author_id: lojistaId, kind: 'dia_a_dia', body: 'Segunda publicação para o teste.' }).select('id').single();
  await admin.from('feed_hides').delete().eq('user_id', leitorId);
  try {
    assert.ok((await feed(leitor, 'recentes')).some((p) => p.id === mine!.id));
    // ocultar uma publicação
    assert.equal((await leitor.from('feed_hides').insert({ user_id: leitorId, post_id: mine!.id })).error, null);
    for (const m of ['para_voce', 'recentes']) {
      const list = await feed(leitor, m);
      assert.ok(!list.some((p) => p.id === mine!.id), `oculta em ${m}`);
      assert.ok(list.some((p) => p.id === other!.id), `a outra continua em ${m}`);
    }
    assert.ok((await feed(cliente, 'recentes')).some((p) => p.id === mine!.id), 'só para quem ocultou');
    // ninguém vê nem cria o que é de outra pessoa; visitante nada
    assert.equal(((await cliente.from('feed_hides').select('id').eq('user_id', leitorId)).data ?? []).length, 0);
    assert.ok((await cliente.from('feed_hides').insert({ user_id: leitorId, post_id: other!.id })).error);
    assert.ok((await anon().from('feed_hides').select('id')).error || ((await anon().from('feed_hides').select('id')).data ?? []).length === 0);
    // não dá para "mostrar menos" de si mesmo
    assert.ok((await leitor.from('feed_hides').insert({ user_id: leitorId, author_id: leitorId })).error);
    // mostrar menos de um autor: 30 dias, mesmo se a pessoa mandar outra data
    const far = new Date(Date.now() + 400 * 86400000).toISOString();
    assert.equal((await leitor.from('feed_hides').insert({ user_id: leitorId, author_id: lojistaId, until: far })).error, null);
    const mute = (await leitor.rpc('my_feed_mutes')).data as { author_id: string; until: string; name: string }[];
    assert.equal(mute.length, 1);
    assert.equal(mute[0].author_id, lojistaId);
    assert.ok(new Date(mute[0].until).getTime() < Date.now() + 31 * 86400000, 'vale 30 dias');
    for (const m of ['para_voce', 'recentes']) assert.ok(!(await feed(leitor, m)).some((p) => p.author_id === lojistaId), `autor some em ${m}`);
    // Seguindo respeita quem a pessoa escolheu seguir (leitor segue a loja da lojista)
    const shop = (await admin.from('shops').select('id').eq('owner_id', lojistaId).single()).data!.id;
    await admin.from('posts').update({ shop_id: shop }).eq('id', other!.id);
    assert.ok((await feed(leitor, 'seguindo')).some((p) => p.id === other!.id), 'Seguindo mantém');
    // venceu: volta
    await admin.from('feed_hides').update({ until: new Date(Date.now() - 1000).toISOString() }).eq('user_id', leitorId).eq('author_id', lojistaId);
    assert.ok((await feed(leitor, 'recentes')).some((p) => p.id === other!.id), 'depois de 30 dias volta');
    assert.equal(((await leitor.rpc('my_feed_mutes')).data ?? []).length, 0);
    // desfazer
    assert.equal((await leitor.from('feed_hides').delete().eq('post_id', mine!.id)).error, null);
    assert.ok((await feed(leitor, 'recentes')).some((p) => p.id === mine!.id));
    assert.ok((await anon().rpc('my_feed_mutes')).error);
  } finally {
    await admin.from('feed_hides').delete().eq('user_id', leitorId);
    await admin.from('posts').delete().in('id', [mine!.id, other!.id]);
  }
});

test('Para você aprende com o que a pessoa curte, espalha o mesmo autor e diz por que mostrou', async () => {
  const leitor = await signIn('leitor');
  const leitorId = await uid(leitor);
  const carlos = await signIn('prestador-carlos');
  const carlosId = await uid(carlos);
  const pantanal = (await admin.from('posts').select('id, category_id').eq('kind', 'trabalho').neq('author_id', carlosId).eq('status', 'publicado').limit(1).single()).data!;
  const extra: string[] = [];
  try {
    // interesse: reagir a uma publicação aumenta a nota das outras publicações da mesma categoria
    const list = await feed(leitor, 'para_voce');
    const cat = list.find((p) => p.id === pantanal.id)!.category_slug;
    const target = list.find((p) => p.id !== pantanal.id && p.category_slug === cat && p.author_id !== leitorId)!;
    assert.ok(target, 'outra publicação da mesma categoria');
    assert.equal((await leitor.from('post_reactions').insert({ post_id: pantanal.id, user_id: leitorId })).error, null);
    const afterScore = (await feed(leitor, 'para_voce')).find((p) => p.id === target.id)!.score;
    assert.ok(afterScore > target.score + 0.4, `interesse soma (${target.score} → ${afterScore})`);
    const why = ((await leitor.rpc('feed_reasons', { p_posts: [target.id] })).data ?? []) as { post_id: string; reason: string }[];
    assert.match(why[0].reason, /^Porque você se interessa por /);
    assert.ok((await anon().rpc('feed_reasons', { p_posts: [target.id] })).error);
    // variedade: 4 publicações novas do mesmo autor não ficam todas no topo, uma atrás da outra
    for (let i = 0; i < 4; i++) {
      const { data } = await carlos.from('posts').insert({ author_id: carlosId, kind: 'dia_a_dia', body: `Publicação de teste número ${i + 1} para a variedade do feed.` }).select('id').single();
      extra.push(data!.id);
    }
    const top = (await feed(leitor, 'para_voce')).slice(0, 6).map((p) => p.author_id);
    let run = 1, worst = 1;
    for (let i = 1; i < top.length; i++) { run = top[i] === top[i - 1] ? run + 1 : 1; worst = Math.max(worst, run); }
    assert.ok(worst <= 2, `no máximo 2 seguidas do mesmo autor (${top.join(',')})`);
    // a ordem do Recentes não muda
    const rec = await feed(leitor, 'recentes');
    assert.deepEqual(rec.slice(0, 4).map((p) => p.id).sort(), [...extra].sort());
  } finally {
    await admin.from('post_reactions').delete().eq('user_id', leitorId).eq('post_id', pantanal.id);
    if (extra.length) await admin.from('posts').delete().in('id', extra);
  }
});
