import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 1, entrega 3: curtir comentário e compartilhar dentro do Próximo.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;

test('curtir comentário: uma vez por pessoa, contagem, aviso único e bloqueio', async () => {
  const joana = await signIn('candidata');
  const ana = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [joanaId, anaId, leitorId] = [await uid(joana), await uid(ana), await uid(leitor)];
  const { data: post } = await joana.from('posts').insert({ author_id: joanaId, kind: 'dia_a_dia', body: 'Publicação para curtir comentários.' }).select('id').single();
  const { data: com } = await ana.from('post_comments').insert({ post_id: post!.id, author_id: anaId, body: 'Comentário da Ana.' }).select('id').single();
  try {
    assert.equal((await leitor.from('post_comment_likes').insert({ comment_id: com!.id, user_id: leitorId })).error, null);
    assert.equal((await leitor.from('post_comment_likes').insert({ comment_id: com!.id, user_id: leitorId })).error?.code, '23505', 'só uma vez');
    assert.ok((await leitor.from('post_comment_likes').insert({ comment_id: com!.id, user_id: anaId })).error, 'não curte em nome de outra pessoa');
    await joana.from('post_comment_likes').insert({ comment_id: com!.id, user_id: joanaId });
    const { data: counts } = await leitor.rpc('comment_likes', { p_post: post!.id });
    assert.deepEqual(counts, [{ comment_id: com!.id, likes: 2, mine: true }]);
    // tirar e curtir de novo não repete o aviso
    await leitor.from('post_comment_likes').delete().eq('comment_id', com!.id).eq('user_id', leitorId);
    await leitor.from('post_comment_likes').insert({ comment_id: com!.id, user_id: leitorId });
    const { data: avisos } = await admin.from('notifications').select('actor_id').eq('user_id', anaId).eq('kind', 'curtida_comentario').eq('comment_id', com!.id);
    assert.equal(avisos!.length, 2, 'um aviso por pessoa');
    // bloqueio: quem foi bloqueada não curte o comentário de quem bloqueou
    await admin.from('user_blocks').insert({ blocker_id: anaId, blocked_id: leitorId });
    await leitor.from('post_comment_likes').delete().eq('comment_id', com!.id).eq('user_id', leitorId);
    assert.ok((await leitor.from('post_comment_likes').insert({ comment_id: com!.id, user_id: leitorId })).error, 'bloqueio impede a curtida');
    await admin.from('user_blocks').delete().eq('blocker_id', anaId).eq('blocked_id', leitorId);
    // comentário oculto não recebe curtida
    await admin.from('post_comments').update({ status: 'oculto' }).eq('id', com!.id);
    assert.ok((await leitor.from('post_comment_likes').insert({ comment_id: com!.id, user_id: leitorId })).error, 'oculto não recebe curtida');
    assert.ok((await anon().rpc('comment_likes', { p_post: post!.id })).error, 'sem conta não chama');
  } finally {
    await admin.from('notifications').delete().eq('comment_id', com!.id);
    await admin.from('posts').delete().eq('id', post!.id);
  }
});

test('compartilhar: só públicas, aponta para o original, uma vez, aviso e contagem', async () => {
  const joana = await signIn('candidata');
  const ana = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [joanaId, anaId, leitorId] = [await uid(joana), await uid(ana), await uid(leitor)];
  const { data: orig } = await joana.from('posts').insert({ author_id: joanaId, kind: 'dia_a_dia', body: 'Original público para compartilhar.' }).select('id').single();
  const { data: priv } = await joana.from('posts').insert({ author_id: joanaId, kind: 'dia_a_dia', body: 'Só para conexões.', audience: 'conexoes' }).select('id').single();
  const ids = [orig!.id, priv!.id];
  try {
    const { data: s1, error: e1 } = await ana.from('posts').insert({ author_id: anaId, kind: 'dia_a_dia', body: 'Vejam isso', shared_post_id: orig!.id }).select('id, shared_post_id').single();
    assert.equal(e1, null, e1?.message);
    ids.push(s1!.id);
    assert.equal((await ana.from('posts').insert({ author_id: anaId, kind: 'dia_a_dia', body: '', shared_post_id: orig!.id })).error?.code, '23505', 'uma vez por pessoa');
    // compartilhar o compartilhamento leva ao original
    const { data: s2, error: e2 } = await leitor.from('posts').insert({ author_id: leitorId, kind: 'dia_a_dia', body: '', shared_post_id: s1!.id }).select('id, shared_post_id').single();
    assert.equal(e2, null, e2?.message);
    ids.push(s2!.id);
    assert.equal(s2!.shared_post_id, orig!.id);
    // não abre o que é restrito, nem a própria publicação
    assert.ok((await ana.from('posts').insert({ author_id: anaId, kind: 'dia_a_dia', body: '', shared_post_id: priv!.id })).error, 'só conexões não compartilha');
    assert.ok((await joana.from('posts').insert({ author_id: joanaId, kind: 'dia_a_dia', body: '', shared_post_id: orig!.id })).error, 'a própria não');
    assert.ok((await ana.from('posts').insert({ author_id: anaId, kind: 'pedido', body: 'Preciso de alguém', category_id: 1, shared_post_id: orig!.id })).error, 'só como Dia a dia');
    // contagem (também sem conta) e aviso para o autor do original
    const { data: counts } = await anon().rpc('share_counts', { p_posts: [orig!.id] });
    assert.deepEqual(counts, [{ post_id: orig!.id, shares: 2 }]);
    const { data: avisos } = await admin.from('notifications').select('actor_id').eq('user_id', joanaId).eq('kind', 'compartilhou').eq('post_id', orig!.id);
    assert.deepEqual(new Set(avisos!.map((a) => a.actor_id)), new Set([anaId, leitorId]));
    // não dá para trocar o original depois
    await ana.from('posts').update({ shared_post_id: priv!.id }).eq('id', s1!.id);
    assert.equal((await admin.from('posts').select('shared_post_id').eq('id', s1!.id).single()).data!.shared_post_id, orig!.id);
    // original fica só para conexões: o compartilhamento continua, mas quem não é conexão não lê o original
    await admin.from('posts').update({ audience: 'conexoes' }).eq('id', orig!.id);
    assert.equal((await leitor.rpc('feed_posts', { p_post: orig!.id, p_limit: 1 })).data!.length, 0);
    assert.equal((await leitor.from('posts').select('id').eq('id', s1!.id)).data!.length, 1, 'o compartilhamento em si continua visível');
  } finally {
    await admin.from('notifications').delete().in('post_id', ids);
    await admin.from('posts').delete().in('id', ids);
  }
});

test('compartilhar: bloqueio impede', async () => {
  const joana = await signIn('candidata');
  const ana = await signIn('cliente');
  const [joanaId, anaId] = [await uid(joana), await uid(ana)];
  const { data: orig } = await joana.from('posts').insert({ author_id: joanaId, kind: 'dia_a_dia', body: 'Original para o teste de bloqueio.' }).select('id').single();
  await admin.from('user_blocks').insert({ blocker_id: joanaId, blocked_id: anaId });
  try {
    const { error } = await ana.from('posts').insert({ author_id: anaId, kind: 'dia_a_dia', body: '', shared_post_id: orig!.id });
    assert.ok(error, 'bloqueada não compartilha');
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', joanaId).eq('blocked_id', anaId);
    await admin.from('posts').delete().eq('id', orig!.id);
  }
});
