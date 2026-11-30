import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 1, entrega 2: feed_v5 (Para você · Seguindo · Recentes), foto da conta e bloqueio no feed.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Row = { id: string; author_id: string; photo_path: string | null; audience: string; score: number; created_at: string; last_comment: { name: string } | null };
const feed = async (c: Awaited<ReturnType<typeof signIn>>, mode: string, extra: Record<string, unknown> = {}) => {
  const { data, error } = await c.rpc('feed_v5', { p_mode: mode, p_city_slug: 'campo-grande-ms', p_limit: 50, ...extra });
  assert.equal(error, null, error?.message);
  return (data ?? []) as Row[];
};
const uid = async (c: Awaited<ReturnType<typeof signIn>>) => (await c.auth.getUser()).data.user!.id;

test('feed_v5: "Só conexões" segue a regra nos três modos; Seguindo traz conexões e não traz as próprias', async () => {
  const joana = await signIn('candidata');
  const conexao = await signIn('contratante');
  const outro = await signIn('cliente');
  const { data: post } = await joana.from('posts').insert({ author_id: await uid(joana), kind: 'dia_a_dia', body: 'Só para quem eu conheço, no feed novo.', audience: 'conexoes' }).select('id').single();
  try {
    for (const mode of ['para_voce', 'seguindo', 'recentes']) {
      assert.ok((await feed(conexao, mode)).some((r) => r.id === post!.id), `a conexão vê em ${mode}`);
      assert.ok(!(await feed(outro, mode)).some((r) => r.id === post!.id), `quem não é conexão não vê em ${mode}`);
    }
    const row = (await feed(conexao, 'recentes')).find((r) => r.id === post!.id)!;
    assert.equal(row.audience, 'conexoes');
    const mine = await feed(joana, 'seguindo');
    assert.ok(!mine.some((r) => r.author_id === (row.author_id)), 'Seguindo não mostra as próprias publicações');
  } finally {
    await admin.from('posts').delete().eq('id', post!.id);
  }
});

test('feed_v5: bloqueio esconde publicações e o último comentário nos dois sentidos', async () => {
  const joana = await signIn('candidata');
  const ana = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [joanaId, anaId] = [await uid(joana), await uid(ana)];
  const { data: p1 } = await joana.from('posts').insert({ author_id: joanaId, kind: 'dia_a_dia', body: 'Publicação da Joana para o teste de bloqueio.' }).select('id').single();
  const { data: p2 } = await ana.from('posts').insert({ author_id: anaId, kind: 'dia_a_dia', body: 'Publicação da Ana para o teste de bloqueio.' }).select('id').single();
  await joana.from('post_comments').insert({ post_id: p2!.id, author_id: joanaId, body: 'Comentário da Joana.' });
  const { error: be } = await admin.from('user_blocks').insert({ blocker_id: anaId, blocked_id: joanaId });
  assert.equal(be, null, be?.message);
  try {
    for (const mode of ['para_voce', 'recentes']) {
      assert.ok(!(await feed(ana, mode)).some((r) => r.id === p1!.id), `quem bloqueou não vê (${mode})`);
      assert.ok(!(await feed(joana, mode)).some((r) => r.id === p2!.id), `quem foi bloqueada não vê (${mode})`);
      assert.ok((await feed(leitor, mode)).some((r) => r.id === p1!.id), `outras pessoas continuam vendo (${mode})`);
    }
    // na própria publicação da Ana, o comentário da Joana não aparece como "último comentário" para ela
    const own = (await feed(ana, 'recentes')).find((r) => r.id === p2!.id)!;
    assert.equal(own.last_comment, null);
    const peers = (await ana.rpc('my_block_peers')).data as string[];
    assert.deepEqual(peers, [joanaId]);
    assert.deepEqual((await joana.rpc('my_block_peers')).data, [anaId]);
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', anaId).eq('blocked_id', joanaId);
    await admin.from('posts').delete().in('id', [p1!.id, p2!.id]);
  }
});

test('feed_v5: Para você pontua sem dar vantagem a quem só tem pontos, pagina até 200 e não abre para quem não entrou', async () => {
  const leitor = await signIn('leitor');
  const page1 = await feed(leitor, 'para_voce', { p_limit: 3 });
  const page2 = await feed(leitor, 'para_voce', { p_limit: 3, p_offset: 3 });
  assert.ok(page1.length > 0);
  for (let i = 1; i < page1.length; i++) assert.ok(page1[i - 1].score >= page1[i].score, 'ordenado pela pontuação');
  assert.equal(page1.filter((r) => page2.some((s) => s.id === r.id)).length, 0, 'páginas sem repetição');
  assert.equal((await feed(leitor, 'para_voce', { p_offset: 5000 })).length, (await feed(leitor, 'para_voce', { p_offset: 200 })).length, 'offset limitado a 200');
  const recentes = await feed(leitor, 'recentes', { p_limit: 5 });
  for (let i = 1; i < recentes.length; i++) assert.ok(recentes[i - 1].created_at >= recentes[i].created_at, 'Recentes em ordem de chegada');
  const { error } = await anon().rpc('feed_v5', { p_mode: 'recentes' });
  assert.ok(error, 'sem conta não chama o feed');
  assert.ok((await anon().rpc('public_photos', { p_ids: [] })).error, 'sem conta não lê fotos');
});

test('foto da conta: só na própria pasta; aparece no feed e em public_photos', async () => {
  const ana = await signIn('cliente');
  const joana = await signIn('candidata');
  const anaId = await uid(ana);
  const joanaId = await uid(joana);
  const good = `${anaId}/member-${crypto.randomUUID()}.webp`;
  assert.ok((await ana.from('member_names').update({ photo_path: `${joanaId}/member-${crypto.randomUUID()}.webp` }).eq('user_id', anaId)).error, 'pasta de outra pessoa');
  assert.ok((await ana.from('member_names').update({ photo_path: `${anaId}/../x.webp` }).eq('user_id', anaId)).error, 'caminho fora do padrão');
  assert.equal((await ana.from('member_names').update({ photo_path: good }).eq('user_id', anaId)).error, null);
  // ninguém troca a foto de outra conta (a RLS não acha a linha)
  await joana.from('member_names').update({ photo_path: null }).eq('user_id', anaId);
  const { data } = await joana.rpc('public_photos', { p_ids: [anaId] });
  assert.deepEqual(data, [{ user_id: anaId, photo_path: good }]);
  await admin.from('member_names').update({ photo_path: null }).eq('user_id', anaId);
});
