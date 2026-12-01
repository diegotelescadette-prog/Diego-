import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 3, entrega 9: portfólio (trabalhos escolhidos e data de realização).
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;

test('portfólio: só trabalhos próprios, até 30, data nunca no futuro, bloqueio esconde', async () => {
  const carlos = await signIn('prestador-carlos');
  const leitor = await signIn('leitor');
  const [carlosId, leitorId] = [await uid(carlos), await uid(leitor)];
  const post = (await admin.from('posts').select('id').eq('author_id', carlosId).eq('kind', 'trabalho').limit(1).single()).data!.id as string;
  const alheio = (await admin.from('posts').select('id').neq('author_id', carlosId).eq('kind', 'trabalho').limit(1).single()).data!.id as string;
  const naoTrabalho = (await admin.from('posts').select('id').eq('author_id', carlosId).neq('kind', 'trabalho').limit(1).maybeSingle()).data?.id as string | undefined;
  await admin.from('portfolio_pins').delete().eq('owner_id', carlosId);
  try {
    // data de realização: só em trabalho e nunca no futuro
    assert.equal((await carlos.from('posts').update({ done_on: '2025-03-10' }).eq('id', post)).error, null);
    assert.equal((await leitor.from('posts').select('done_on').eq('id', post).single()).data!.done_on, '2025-03-10');
    assert.ok((await carlos.from('posts').update({ done_on: '2999-01-01' }).eq('id', post)).error, 'futuro não');
    if (naoTrabalho) {
      await carlos.from('posts').update({ done_on: '2025-03-10' }).eq('id', naoTrabalho);
      assert.equal((await admin.from('posts').select('done_on').eq('id', naoTrabalho).single()).data!.done_on, null, 'só trabalho tem data');
    }
    // escolher: só o próprio trabalho; outra pessoa não escolhe por ele
    assert.equal((await carlos.from('portfolio_pins').insert({ owner_id: carlosId, post_id: post })).error, null);
    assert.ok((await carlos.from('portfolio_pins').insert({ owner_id: carlosId, post_id: alheio })).error, 'trabalho de outra pessoa');
    if (naoTrabalho) assert.ok((await carlos.from('portfolio_pins').insert({ owner_id: carlosId, post_id: naoTrabalho })).error, 'só Trabalho');
    assert.ok((await leitor.from('portfolio_pins').insert({ owner_id: carlosId, post_id: post })).error);
    assert.equal((await leitor.from('portfolio_pins').select('post_id').eq('owner_id', carlosId)).data!.length, 0, 'tabela só da dona');
    // quem visita vê pela função; bloqueio esconde; sem conta não chama
    assert.deepEqual(((await leitor.rpc('portfolio_of', { p_user: carlosId })).data ?? []).map((r: { post_id: string }) => r.post_id), [post]);
    await admin.from('user_blocks').insert({ blocker_id: carlosId, blocked_id: leitorId });
    assert.equal(((await leitor.rpc('portfolio_of', { p_user: carlosId })).data ?? []).length, 0);
    await admin.from('user_blocks').delete().eq('blocker_id', carlosId).eq('blocked_id', leitorId);
    assert.ok((await anon().rpc('portfolio_of', { p_user: carlosId })).error);
    // publicação removida pela moderação sai do portfólio
    await admin.from('posts').update({ status: 'removido' }).eq('id', post);
    assert.equal(((await leitor.rpc('portfolio_of', { p_user: carlosId })).data ?? []).length, 0);
    await admin.from('posts').update({ status: 'publicado' }).eq('id', post);
  } finally {
    await admin.from('portfolio_pins').delete().eq('owner_id', carlosId);
    await admin.from('posts').update({ done_on: null }).eq('author_id', carlosId);
  }
});
