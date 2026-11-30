import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { APP, admin, signIn, viewer } from './helpers.ts';

after(async () => { await admin.from('app_errors').delete().like('message', 'Teste de aviso%'); });

test('aviso de erro: agrupa, avisa o dono só no erro novo ou que voltou, e só a equipe vê', async () => {
  const tag = `Teste de aviso ${Date.now()}`;
  const dono = await signIn('admin');
  const { data: me } = await dono.auth.getUser();
  const notes = async () => ((await admin.from('notifications').select('id, data').eq('user_id', me.user!.id).eq('kind', 'erro_app')).data ?? [])
    .filter((n) => String((n.data as { mensagem?: string }).mensagem).startsWith(tag));

  assert.equal((await admin.rpc('log_app_error', { p_source: 'servidor', p_message: `${tag} pedido 123 de joao@exemplo.com`, p_path: '/pedidos/1', p_digest: 'abc' })).error, null);
  assert.equal((await admin.rpc('log_app_error', { p_source: 'servidor', p_message: `${tag} pedido 456 de joao@exemplo.com`, p_path: '/pedidos/2', p_digest: null })).error, null);
  const { data: rows } = await admin.from('app_errors').select('*').like('message', `${tag}%`);
  assert.equal(rows!.length, 1, 'números diferentes, mesmo erro');
  assert.equal(rows![0].count, 2);
  assert.doesNotMatch(rows![0].message, /joao@exemplo/, 'e-mail apagado');
  assert.equal((await notes()).length, 1, 'um aviso só');

  const list = (await dono.rpc('admin_app_errors')).data as { id: number; message: string }[];
  const mine = list.find((r) => r.message.startsWith(tag))!;
  assert.ok(mine);
  assert.equal((await dono.rpc('admin_resolve_app_error', { p_id: mine.id })).error, null);
  await admin.rpc('log_app_error', { p_source: 'servidor', p_message: `${tag} pedido 789 de joao@exemplo.com`, p_path: '/pedidos/3', p_digest: null });
  const after2 = await notes();
  assert.equal(after2.length, 2, 'voltou depois de resolvido: avisa de novo');
  assert.ok(after2.some((n) => String((n.data as { voltou?: unknown }).voltou) === 'true'));

  const leitor = await viewer();
  assert.match((await leitor.rpc('admin_app_errors')).error?.message ?? '', /not_allowed|permission/);
  assert.ok((await leitor.rpc('log_app_error', { p_source: 'servidor', p_message: 'x', p_path: null, p_digest: null })).error, 'conta comum não grava direto');
  assert.deepEqual((await leitor.from('app_errors').select('id').limit(1)).data ?? [], []);

  await admin.from('rate_events').delete().eq('kind', 'erro-app');
  // Pela rota do app (erro na tela de alguém), mesmo sem conta.
  const r = await fetch(`${APP}/api/erro`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: `${tag} tela`, path: '/buscar?q=x', digest: null }) });
  assert.equal(r.status, 204);
  const { data: nav } = await admin.from('app_errors').select('source, last_path').eq('message', `${tag} tela`).single();
  assert.deepEqual(nav, { source: 'navegador', last_path: '/buscar' });
  assert.equal((await fetch(`${APP}/api/erro`, { method: 'POST', body: 'x' })).status, 400);
});
