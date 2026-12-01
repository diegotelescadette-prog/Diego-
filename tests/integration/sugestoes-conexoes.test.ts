import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 5, entrega 15: pessoas que você talvez conheça.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
type S = { user_id: string; reason: string };
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const sugg = async (c: Client) => ((await c.rpc('suggest_people', { p_limit: 24 })).data ?? []) as S[];
const reasonOf = (list: S[], id: string) => list.find((s) => s.user_id === id)?.reason;

test('sugestões: grupos, conexões em comum e comentários; sem conexões, bloqueio nem dados privados', async () => {
  const leitor = await signIn('leitor');
  const [leitorId, clienteId, lojistaId, candidataId, carlosId] = await Promise.all([
    uid(leitor), uid(await signIn('cliente')), uid(await signIn('lojista')), uid(await signIn('candidata')), uid(await signIn('prestador-carlos')),
  ]);
  let list = await sugg(leitor);
  assert.ok(!list.some((s) => s.user_id === leitorId), 'nunca a própria conta');
  for (const s of list) for (const k of Object.keys(s)) assert.ok(!/phone|email|cpf|whats/i.test(k), `sem campo privado: ${k}`);
  assert.equal(reasonOf(list, clienteId), 'Participa de um grupo com você');
  const post = (await admin.from('posts').insert({ author_id: leitorId, kind: 'dia_a_dia', body: 'Alguém indica um bom eletricista?' }).select('id').single()).data!.id as string;
  try {
    // conexão em comum: leitor conecta com a candidata, que é conexão da lojista
    await admin.from('connections').insert({ requester_id: leitorId, addressee_id: candidataId, status: 'aceita' });
    list = await sugg(leitor);
    assert.ok(!list.some((s) => s.user_id === candidataId), 'conexão sai das sugestões');
    assert.equal(reasonOf(list, lojistaId), '1 conexão em comum');
    assert.equal(list[0].user_id, lojistaId, 'conexão em comum vem primeiro');
    // comentou na publicação
    await admin.from('post_comments').insert({ post_id: post, author_id: carlosId, author_name: 'Carlos', body: 'Eu atendo aí!' });
    assert.equal(reasonOf(await sugg(leitor), carlosId), 'Comentou nas suas publicações');
    // bloqueio esconde
    await admin.from('user_blocks').insert({ blocker_id: clienteId, blocked_id: leitorId });
    assert.ok(!(await sugg(leitor)).some((s) => s.user_id === clienteId), 'bloqueio');
    await admin.from('user_blocks').delete().eq('blocker_id', clienteId).eq('blocked_id', leitorId);
    // "Agora não": some por 90 dias, mesmo que mande outra data
    const far = new Date(Date.now() + 900 * 86400000).toISOString();
    assert.equal((await leitor.from('suggestion_dismissals').insert({ user_id: leitorId, dismissed_id: clienteId, until: far })).error, null);
    assert.ok(!(await sugg(leitor)).some((s) => s.user_id === clienteId), 'dispensada');
    const d = (await admin.from('suggestion_dismissals').select('until').eq('user_id', leitorId).single()).data!;
    assert.ok(new Date(d.until).getTime() < Date.now() + 91 * 86400000, '90 dias');
    assert.ok((await leitor.from('suggestion_dismissals').update({ until: far }).eq('user_id', leitorId)).error
      || new Date((await admin.from('suggestion_dismissals').select('until').eq('user_id', leitorId).single()).data!.until).getTime() < Date.now() + 91 * 86400000, 'não estende o prazo');
    assert.ok((await leitor.from('suggestion_dismissals').insert({ user_id: leitorId, dismissed_id: leitorId })).error, 'não dispensa a si mesmo');
    const outro = await signIn('cliente');
    assert.ok((await outro.from('suggestion_dismissals').insert({ user_id: leitorId, dismissed_id: lojistaId })).error, 'só para si');
    assert.equal(((await outro.from('suggestion_dismissals').select('dismissed_id').eq('user_id', leitorId)).data ?? []).length, 0, 'privado');
    // venceu: volta
    await admin.from('suggestion_dismissals').update({ until: new Date(Date.now() - 1000).toISOString() }).eq('user_id', leitorId);
    assert.ok((await sugg(leitor)).some((s) => s.user_id === clienteId), 'volta depois do prazo');
    assert.ok((await anon().rpc('suggest_people', {})).error, 'visitante sem conta não chama');
  } finally {
    await admin.from('suggestion_dismissals').delete().eq('user_id', leitorId);
    await admin.from('connections').delete().eq('requester_id', leitorId).eq('addressee_id', candidataId);
    await admin.from('user_blocks').delete().eq('blocker_id', clienteId).eq('blocked_id', leitorId);
    await admin.from('posts').delete().eq('id', post);
  }
});
