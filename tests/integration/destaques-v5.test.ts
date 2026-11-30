import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 2, entrega 6: Destaques (coleções permanentes de Momentos).
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const story = async (c: Client, audience = 'publico') => {
  const me = await uid(c);
  const { data, error } = await c.from('stories').insert({ author_id: me, kind: 'foto', path: `${me}/momento-${randomUUID()}.webp`, audience }).select('id').single();
  assert.equal(error, null, error?.message);
  return data!.id as string;
};
type H = { id: string; title: string; items: { id: string }[] };
const highlights = async (c: Client, owner: string) => ((await c.rpc('profile_highlights', { p_user: owner })).data ?? []) as H[];

test('Destaques: só momentos próprios, ficam depois das 24 horas e seguem quem vê e bloqueio', async () => {
  const joana = await signIn('candidata');
  const conexao = await signIn('contratante');
  const leitor = await signIn('leitor');
  const [joanaId, leitorId] = [await uid(joana), await uid(leitor)];
  const pub = await story(joana);
  const priv = await story(joana, 'conexoes');
  const alheio = await story(leitor);
  const { data: h, error } = await joana.from('story_highlights').insert({ owner_id: joanaId, title: '  Obras  ', cover_story_id: pub }).select('id, title').single();
  assert.equal(error, null, error?.message);
  assert.equal(h!.title, 'Obras');
  try {
    assert.equal((await joana.from('story_highlight_items').insert([{ highlight_id: h!.id, story_id: pub, sort: 0 }, { highlight_id: h!.id, story_id: priv, sort: 1 }])).error, null);
    assert.ok((await joana.from('story_highlight_items').insert({ highlight_id: h!.id, story_id: alheio })).error, 'momento de outra pessoa não entra');
    assert.ok((await leitor.from('story_highlight_items').insert({ highlight_id: h!.id, story_id: alheio })).error, 'não mexe no destaque de outra pessoa');
    assert.ok((await joana.from('story_highlights').insert({ owner_id: joanaId, title: 'x', cover_story_id: alheio })).error, 'capa de outra pessoa não');
    // depois das 24 horas o momento some da faixa, mas fica no Destaque
    await admin.from('stories').update({ expires_at: new Date(Date.now() - 3600_000).toISOString() }).in('id', [pub, priv]);
    const forConn = (await highlights(conexao, joanaId)).find((x) => x.id === h!.id)!;
    assert.deepEqual(forConn.items.map((i) => i.id), [pub, priv], 'conexão vê os dois, na ordem');
    const forOther = (await highlights(leitor, joanaId)).find((x) => x.id === h!.id)!;
    assert.deepEqual(forOther.items.map((i) => i.id), [pub], 'quem não é conexão só vê o público');
    assert.equal((await leitor.from('story_highlights').select('id').eq('id', h!.id)).data!.length, 0, 'tabela só para a dona');
    // denúncia de momento visto no Destaque funciona
    assert.equal((await leitor.from('story_reports').insert({ reporter_id: leitorId, story_id: pub, reason: 'spam' })).error, null);
    assert.ok((await leitor.from('story_reports').insert({ reporter_id: leitorId, story_id: priv, reason: 'spam' })).error, 'não denuncia o que não vê');
    // bloqueio esconde o Destaque inteiro
    await admin.from('user_blocks').insert({ blocker_id: joanaId, blocked_id: leitorId });
    assert.equal((await highlights(leitor, joanaId)).length, 0);
    await admin.from('user_blocks').delete().eq('blocker_id', joanaId).eq('blocked_id', leitorId);
    // a dona sabe o que está guardado; visitante sem conta não chama
    assert.equal((await joana.rpc('story_in_highlight', { p_story: pub })).data, true);
    assert.equal((await leitor.rpc('story_in_highlight', { p_story: pub })).data, false);
    assert.ok((await anon().rpc('profile_highlights', { p_user: joanaId })).error);
  } finally {
    await admin.from('story_reports').delete().in('story_id', [pub, priv]);
    await admin.from('story_highlights').delete().eq('id', h!.id);
    await admin.from('stories').delete().in('id', [pub, priv, alheio]);
  }
});
