import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, profileId, signIn, viewer } from './helpers.ts';

const reseed = () => execSync('npm run -s seed:demo', { stdio: 'ignore' });
before(reseed);
after(reseed);

type Recs = { total: number; network: number; names: string[]; notes: { name: string; note: string; network: boolean }[]; mine: boolean; my_note: string | null };

test('indicar: só profissional publicado, sem se indicar, recado sem ofensa, aviso para o profissional', async () => {
  const leitor = await viewer();
  const carlos = await signIn('prestador-carlos');
  const carlosId = await profileId('carlos');
  const { data: me } = await leitor.auth.getUser();
  assert.match((await carlos.rpc('recommend_provider', { p_provider: carlosId })).error?.message ?? '', /not_allowed/, 'não se indica');
  assert.match((await leitor.rpc('recommend_provider', { p_provider: me.user!.id })).error?.message ?? '', /not_allowed/, 'só profissional publicado');
  assert.match((await leitor.rpc('recommend_provider', { p_provider: carlosId, p_note: 'Seu idiota' })).error?.message ?? '', /blocked_word/);
  assert.equal((await leitor.rpc('recommend_provider', { p_provider: carlosId, p_note: 'Muito educado.' })).error, null);
  assert.equal((await leitor.rpc('recommend_provider', { p_provider: carlosId, p_note: 'Muito educado e rápido.' })).error, null, 'repetir só troca o recado');
  const r = (await leitor.rpc('provider_recommendations', { p_provider: carlosId })).data as Recs;
  assert.equal(Number(r.total), 2, 'Joana (demonstração) e o leitor');
  assert.equal(r.mine, true);
  assert.equal(r.my_note, 'Muito educado e rápido.');
  assert.equal(Number(r.network), 0, 'nenhuma conexão do leitor indicou');
  const { data: n } = await admin.from('notifications').select('kind').eq('user_id', carlosId).eq('kind', 'indicacao');
  assert.equal(n!.length, 2 - 1, 'só um aviso por pessoa (a da demonstração foi direto no banco)');
  assert.ok((await leitor.from('recommendations').select('provider_id')).error, 'a tabela não é lida direto');
  assert.equal((await leitor.rpc('unrecommend_provider', { p_provider: carlosId })).error, null);
  assert.equal(Number(((await leitor.rpc('provider_recommendations', { p_provider: carlosId })).data as Recs).total), 1);
});

test('rede: "indicado por quem você conhece" e a lista da Início', async () => {
  const contratante = await signIn('contratante');
  const cliente = await signIn('cliente');
  const carlosId = await profileId('carlos');
  const mine = (await contratante.rpc('provider_recommendations', { p_provider: carlosId })).data as Recs;
  assert.equal(Number(mine.network), 1);
  assert.deepEqual(mine.names, ['Joana Exemplo (demo)']);
  assert.equal(mine.notes[0].network, true);
  const home = (await contratante.rpc('network_recommended')).data as { slug: string; network: number; names: string[] }[];
  assert.deepEqual(home.map((h) => h.slug).sort(), ['carlos-demo', 'pantanal-demo']);
  assert.deepEqual(home[0].names, ['Joana Exemplo (demo)']);
  // quem não tem conexão que indicou não vê nada na Início
  assert.equal(((await cliente.rpc('network_recommended')).data as unknown[]).length, 0);
  assert.equal(Number(((await cliente.rpc('provider_recommendations', { p_provider: carlosId })).data as Recs).network), 0);
});
