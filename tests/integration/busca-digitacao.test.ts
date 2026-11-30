import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admin, viewer } from './helpers.ts';

async function names(q: string) {
  const c = await viewer();
  const { data } = await c.rpc('query_service_ids', { p_q: q });
  const ids = ((data ?? []) as { service_id: number }[]).map((r) => r.service_id);
  const { data: s } = await admin.from('services').select('id, name').in('id', ids.length ? ids : [-1]);
  return (s ?? []).map((x) => x.name as string).sort();
}

test('busca com erro de digitação acha o serviço; quem digita certo vê o mesmo de antes', async () => {
  const c = await viewer();
  assert.ok((await names('eletrisista')).includes('Eletricista'));
  assert.ok((await names('pedrero')).includes('Pedreiro'));
  assert.ok((await names('eletrisista em casa')).includes('Eletricista'), 'frase com o erro no meio');
  assert.equal((await c.rpc('query_was_corrected', { p_q: 'eletrisista' })).data, true);
  // Exata continua igual e não é marcada como corrigida.
  assert.ok((await names('eletricista')).includes('Eletricista'));
  assert.equal((await c.rpc('query_was_corrected', { p_q: 'eletricista' })).data, false);
  // Palavras curtas ou sem parecido não inventam resultado.
  assert.deepEqual(await names('xyzwq'), []);
  assert.deepEqual(await names('abc'), []);
  // A busca de prestadores usa a mesma regra.
  const { data } = await c.rpc('search_providers', { p_q: 'eletrisista', p_limit: 50 });
  assert.ok(((data ?? []) as { display_name: string }[]).some((p) => p.display_name === 'Elétrica Pantanal (demo)'));
});
