import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, profileId, signIn, viewer } from './helpers.ts';

after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Row = { rule: string; qty: number; points: number };
const total = (rows: Row[]) => Math.max(0, rows.reduce((n, r) => n + Number(r.points), 0));

test('pontos: calculados do que já existe, detalhe só para o dono, total para quem vê o perfil, e ordenam a busca', async () => {
  const pantanal = await signIn('prestador-pantanal');
  const mine = (await pantanal.rpc('my_points')).data as Row[];
  const by = (r: string) => mine.find((x) => x.rule === r)!;
  assert.equal(mine.length, 8);
  assert.equal(by('verificacao').points, 50);
  assert.equal(by('cliente_confirmou').qty, 1);
  const pid = await profileId('pantanal');
  const leitor = await viewer();
  const pts = (await leitor.rpc('provider_points', { p_ids: [pid] })).data as { provider_id: string; points: number }[];
  assert.equal(pts[0].points, total(mine), 'o total público é a soma do detalhe');
  assert.match((await leitor.rpc('points_breakdown', { p_provider: pid })).error?.message ?? '', /permission denied/, 'detalhe de outro não abre');
  assert.deepEqual((await leitor.rpc('my_points')).data, [], 'quem não é prestador não tem pontos');

  // Perfil pausado não aparece para outros.
  const paulo = await profileId('paulo');
  assert.deepEqual((await leitor.rpc('provider_points', { p_ids: [paulo] })).data, []);

  // Indicação vale 15; reação do próprio prestador não conta.
  const carlos = await profileId('carlos');
  const before = Number(((await leitor.rpc('provider_points', { p_ids: [carlos] })).data as { points: number }[])[0].points);
  const { data: lu } = await leitor.auth.getUser();
  await admin.from('recommendations').insert({ recommender_id: lu.user!.id, provider_id: carlos });
  const afterRec = Number(((await leitor.rpc('provider_points', { p_ids: [carlos] })).data as { points: number }[])[0].points);
  assert.equal(afterRec, before + 15);
  const { data: cp } = await admin.from('posts').select('id').eq('author_id', carlos).eq('kind', 'trabalho').limit(1);
  if (cp?.length) {
    await admin.from('post_reactions').upsert({ post_id: cp[0].id, user_id: carlos, reaction: 'valeu' });
    const again = Number(((await leitor.rpc('provider_points', { p_ids: [carlos] })).data as { points: number }[])[0].points);
    assert.equal(again, afterRec, 'reação própria não soma');
  }

  // Denúncia procedente tira 50, sem ficar negativo.
  const ze = await profileId('ze');
  await admin.from('reports').insert({ provider_id: ze, reason: 'outro', status: 'procedente' });
  const zeRows = ((await (await signIn('prestador-ze')).rpc('my_points')).data as Row[]);
  assert.equal(zeRows.find((r) => r.rule === 'denuncias')!.points, -50);
  assert.equal(Number(((await leitor.rpc('provider_points', { p_ids: [ze] })).data as { points: number }[])[0].points), 0);

  // Na busca, dentro do mesmo grupo (atende hoje ou não), mais pontos vem antes.
  const { data: res } = await leitor.rpc('search_providers', { p_limit: 50 });
  const list = res as { id: string; available_today: boolean }[];
  const pmap = new Map(((await leitor.rpc('provider_points', { p_ids: list.map((r) => r.id) })).data as { provider_id: string; points: number }[]).map((r) => [r.provider_id, Number(r.points)]));
  for (let i = 1; i < list.length; i++) {
    if (list[i].available_today === list[i - 1].available_today) assert.ok(pmap.get(list[i - 1].id)! >= pmap.get(list[i].id)!, 'ordem por pontos');
  }
});
