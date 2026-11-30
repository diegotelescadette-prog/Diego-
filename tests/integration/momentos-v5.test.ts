import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 2, entrega 4: Momentos com quem vê, bloqueio, texto sobre a imagem, reações e quem viu.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const story = async (c: Client, extra: Record<string, unknown> = {}) => {
  const me = await uid(c);
  const { data, error } = await c.from('stories').insert({ author_id: me, kind: 'foto', path: `${me}/momento-${randomUUID()}.webp`, ...extra }).select('id').single();
  assert.equal(error, null, error?.message);
  return data!.id as string;
};
const inFeed = async (c: Client, id: string) =>
  ((await c.rpc('stories_feed')).data as { items: { id: string }[] }[] ?? []).some((g) => g.items.some((i) => i.id === id));

test('momento "Só conexões": a conexão vê, os outros e visitantes não', async () => {
  const joana = await signIn('candidata');
  const conexao = await signIn('contratante');
  const outro = await signIn('leitor');
  const id = await story(joana, { audience: 'conexoes', overlay_text: '  Obra entregue!  ', overlay_style: 'marca' });
  try {
    assert.ok(await inFeed(conexao, id), 'conexão vê');
    assert.ok(!(await inFeed(outro, id)), 'quem não é conexão não vê');
    assert.equal((await outro.from('stories').select('id').eq('id', id)).data!.length, 0);
    assert.equal(((await anon().from('stories').select('id').eq('id', id)).data ?? []).length, 0, 'visitante não vê');
    assert.ok(await inFeed(joana, id), 'a autora vê');
    const { data: row } = await admin.from('stories').select('overlay_text, overlay_style, audience').eq('id', id).single();
    assert.deepEqual(row, { overlay_text: 'Obra entregue!', overlay_style: 'marca', audience: 'conexoes' });
    assert.ok((await joana.from('stories').insert({ author_id: await uid(joana), kind: 'foto', path: `${await uid(joana)}/x.webp`, audience: 'amigos' })).error, 'quem vê inválido');
    assert.ok((await joana.from('stories').insert({ author_id: await uid(joana), kind: 'foto', path: `${await uid(joana)}/y.webp`, overlay_text: 'x'.repeat(81) })).error, 'texto longo');
  } finally {
    await admin.from('stories').delete().eq('id', id);
  }
});

test('bloqueio esconde os momentos nos dois sentidos', async () => {
  const ana = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [anaId, leitorId] = [await uid(ana), await uid(leitor)];
  const id = await story(ana);
  const id2 = await story(leitor);
  await admin.from('user_blocks').insert({ blocker_id: anaId, blocked_id: leitorId });
  try {
    assert.ok(!(await inFeed(leitor, id)), 'quem foi bloqueado não vê');
    assert.ok(!(await inFeed(ana, id2)), 'quem bloqueou não vê');
    assert.ok(await inFeed(await signIn('contratante'), id), 'outras pessoas veem');
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', anaId).eq('blocked_id', leitorId);
    await admin.from('stories').delete().in('id', [id, id2]);
  }
});

test('reagir ao momento, aviso único e quem viu só para o autor', async () => {
  const ana = await signIn('cliente');
  const leitor = await signIn('leitor');
  const outro = await signIn('contratante');
  const [anaId, leitorId] = [await uid(ana), await uid(leitor)];
  const id = await story(ana);
  try {
    assert.equal((await leitor.from('story_views').insert({ story_id: id, viewer_id: leitorId })).error, null);
    assert.equal((await leitor.from('story_reactions').insert({ story_id: id, user_id: leitorId, reaction: 'inspirou' })).error, null);
    assert.equal((await leitor.from('story_reactions').insert({ story_id: id, user_id: leitorId, reaction: 'valeu' })).error?.code, '23505');
    assert.equal((await leitor.from('story_reactions').update({ reaction: 'valeu' }).eq('story_id', id).eq('user_id', leitorId)).error, null);
    assert.ok((await ana.from('story_reactions').insert({ story_id: id, user_id: anaId, reaction: 'valeu' })).error, 'não reage ao próprio');
    assert.ok((await outro.from('story_reactions').insert({ story_id: id, user_id: leitorId, reaction: 'valeu' })).error, 'não reage por outra pessoa');
    // tirar e reagir de novo não repete o aviso
    await leitor.from('story_reactions').delete().eq('story_id', id).eq('user_id', leitorId);
    await leitor.from('story_reactions').insert({ story_id: id, user_id: leitorId, reaction: 'to_junto' });
    const { data: avisos } = await admin.from('notifications').select('id').eq('user_id', anaId).eq('kind', 'reacao_momento').eq('actor_id', leitorId);
    assert.equal(avisos!.length, 1);
    // quem viu: a autora recebe nome e reação; outra pessoa recebe nada
    const { data: viewers } = await ana.rpc('story_viewers', { p_story: id });
    assert.equal(viewers!.length, 1);
    assert.equal(viewers![0].user_id, leitorId);
    assert.equal(viewers![0].reaction, 'to_junto');
    assert.equal(Object.keys(viewers![0]).sort().join(','), 'name,photo_path,reaction,seen_at,user_id', 'sem telefone ou e-mail');
    assert.deepEqual((await leitor.rpc('story_viewers', { p_story: id })).data, []);
    assert.ok((await anon().rpc('story_viewers', { p_story: id })).error, 'visitante não chama');
    // a reação aparece na faixa de quem reagiu; a de outra pessoa não é lida
    const g = ((await leitor.rpc('stories_feed')).data as { items: { id: string; my_reaction: string | null }[] }[]).flatMap((x) => x.items).find((i) => i.id === id)!;
    assert.equal(g.my_reaction, 'to_junto');
    assert.equal((await outro.from('story_reactions').select('user_id').eq('story_id', id)).data!.length, 0);
  } finally {
    await admin.from('notifications').delete().eq('user_id', anaId).eq('kind', 'reacao_momento');
    await admin.from('stories').delete().eq('id', id);
  }
});
