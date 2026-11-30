import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admin, signIn } from './helpers.ts';

type Num = { area: string; item: string; last7: number; last30: number; total: number };

test('números de cada área: só admin vê, só contagens; exportação de contas só pelo dono e fica no histórico', async () => {
  const dono = await signIn('admin');
  const cliente = await signIn('cliente');
  assert.match((await cliente.rpc('admin_module_numbers')).error?.message ?? '', /not_allowed/);
  const { data, error } = await dono.rpc('admin_module_numbers');
  assert.equal(error, null);
  const rows = data as Num[];
  assert.deepEqual([...new Set(rows.map((r) => r.area))], ['Contas', 'Serviços', 'Trabalho', 'Comércio', 'Comunidade', 'Encontros', 'Eventos']);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(), ['area', 'item', 'last30', 'last7', 'total']);
    assert.ok(Number(r.last7) <= Number(r.last30) && Number(r.last30) <= Number(r.total), r.item);
  }
  const { count } = await admin.from('posts').select('id', { count: 'exact', head: true });
  assert.equal(Number(rows.find((r) => r.item === 'Publicações')!.total), count);

  assert.match((await cliente.rpc('owner_log_export', { p_rows: 3, p_filter: '' })).error?.message ?? '', /not_allowed/);
  assert.equal((await dono.rpc('owner_log_export', { p_rows: 12, p_filter: 'banidas' })).error, null);
  const { data: me } = await dono.auth.getUser();
  const { data: log } = await admin.from('moderation_log').select('action, note, actor_id').eq('action', 'exportou_contas').order('id', { ascending: false }).limit(1);
  assert.equal(log![0].actor_id, me.user!.id);
  assert.equal(log![0].note, '12 contas (banidas)');
});
