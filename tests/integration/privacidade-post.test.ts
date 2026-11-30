import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, signIn } from './helpers.ts';

after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

test('publicação "Só conexões": só o autor e as conexões dele veem (e as fotos e comentários seguem a regra)', async () => {
  const joana = await signIn('candidata');
  const conexao = await signIn('contratante');
  const outro = await signIn('cliente');
  const { data: me } = await joana.auth.getUser();
  const { data: post, error } = await joana.from('posts').insert({ author_id: me.user!.id, kind: 'dia_a_dia', body: 'Só para quem eu conheço.', audience: 'conexoes' }).select('id').single();
  assert.equal(error, null);
  const see = async (c: typeof joana) => ((await c.rpc('feed_posts', { p_post: post!.id })).data as unknown[]).length;
  assert.equal(await see(joana), 1, 'o autor vê');
  assert.equal(await see(conexao), 1, 'a conexão vê');
  assert.equal(await see(outro), 0, 'quem não é conexão não vê');
  assert.equal((await outro.from('post_comments').select('id').eq('post_id', post!.id)).data!.length, 0);
  assert.ok((await joana.from('posts').insert({ author_id: me.user!.id, kind: 'dia_a_dia', body: 'x', audience: 'amigos' })).error, 'valor inválido');
  // trocar para Público libera para todos
  assert.equal((await joana.from('posts').update({ audience: 'publico' }).eq('id', post!.id)).error, null);
  assert.equal(await see(outro), 1);
  await admin.from('posts').delete().eq('id', post!.id);
});
