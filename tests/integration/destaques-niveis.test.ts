import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn, viewer, profileId } from './helpers.ts';

const reseed = () => execSync('npm run -s seed:demo', { stdio: 'ignore' });
before(reseed);
after(reseed);

type Star = { id: string; slug: string; week_points: number; total_points: number };

/** Indicações de várias contas demo para um prestador (montadas pela equipe, para o teste). */
async function recommend(providerId: string, n: number) {
  const { data } = await admin.auth.admin.listUsers({ perPage: 200 });
  const others = data.users.filter((u) => u.id !== providerId).slice(0, n);
  const { error } = await admin.from('recommendations').insert(others.map((u) => ({ recommender_id: u.id, provider_id: providerId })));
  assert.equal(error, null, error?.message);
}

test('destaques da semana: só pontos da semana, só perfis visíveis, e só para quem entrou', async () => {
  const leitor = await viewer();
  const { data, error } = await leitor.rpc('weekly_highlights', { p_limit: 6 });
  assert.equal(error, null, error?.message);
  const stars = data as Star[];
  assert.ok(stars.length > 0);
  assert.equal(stars[0].slug, 'pantanal-demo');
  assert.ok(stars.every((s) => s.week_points > 0 && s.total_points >= s.week_points));
  for (let i = 1; i < stars.length; i++) assert.ok(stars[i - 1].week_points >= stars[i].week_points);

  // perfil suspenso não aparece, mesmo com pontos na semana
  const sergio = await profileId('sergio');
  await recommend(sergio, 7);
  const again = (await leitor.rpc('weekly_highlights', { p_limit: 12 })).data as Star[];
  assert.ok(!again.some((s) => s.id === sergio));

  // o limite é respeitado
  assert.equal(((await leitor.rpc('weekly_highlights', { p_limit: 1 })).data as Star[]).length, 1);

  // visitante e contas comuns não chamam as funções internas
  assert.ok((await anon().rpc('weekly_highlights', { p_limit: 6 })).error);
  assert.ok((await leitor.rpc('points_since', { p_provider: sergio, p_since: new Date(0).toISOString() })).error);
  assert.ok((await anon().rpc('check_my_level')).error);
});

test('aviso de nível: a primeira vez só registra; ao subir avisa uma vez', async () => {
  const ze = await signIn('prestador-ze');
  const zeId = await profileId('ze');
  assert.equal((await ze.rpc('check_my_level')).error, null);
  const levels = async () => ((await ze.from('notifications').select('kind, data').eq('kind', 'nivel')).data ?? []) as { data: { nivel: string; pontos: number } }[];
  assert.equal((await levels()).length, 0);

  await recommend(zeId, 7); // 7 x 15 = 105 pontos: Ativo
  await ze.rpc('check_my_level');
  const got = await levels();
  assert.equal(got.length, 1);
  assert.equal(got[0].data.nivel, 'Ativo');
  assert.equal(got[0].data.pontos, 105);

  await ze.rpc('check_my_level');
  assert.equal((await levels()).length, 1);

  // conta que não é prestador não ganha registro nem aviso
  const leitor = await viewer();
  assert.equal((await leitor.rpc('check_my_level')).error, null);
  assert.equal(((await leitor.from('notifications').select('kind').eq('kind', 'nivel')).data ?? []).length, 0);
  // a tabela de níveis é interna
  assert.equal(((await ze.from('provider_levels').select('*')).data ?? []).length, 0);
});

test('pedido concluído: o prestador recebe o lembrete para mostrar o trabalho, uma vez', async () => {
  const carlos = await signIn('prestador-carlos');
  const carlosId = await profileId('carlos');
  const cliente = await signIn('cliente');
  const clientId = (await cliente.auth.getUser()).data.user!.id;
  const pkg = (await admin.from('service_packages').select('id, service_id').eq('slug', 'desentupir-pia').single()).data!;
  const { id: hood, city_id: city } = (await admin.from('neighborhoods').select('id, city_id').eq('slug', 'centro').single()).data!;
  const { data: b, error } = await admin.from('bookings').insert({
    client_id: clientId, provider_id: carlosId, city_id: city, service_id: pkg.service_id, neighborhood_id: hood, payment_method: 'dinheiro_na_entrega',
    scheduled_date: new Date().toISOString().slice(0, 10), time_slot: 'manha', total_cents: 12000, status: 'confirmado',
  }).select('id').single();
  assert.equal(error, null, error?.message);

  const reminders = async () => ((await carlos.from('notifications').select('data').eq('kind', 'mostrar_trabalho')).data ?? []) as { data: { pedido: string } }[];
  assert.equal((await reminders()).length, 0);
  assert.equal((await admin.from('bookings').update({ status: 'concluido', completed_at: new Date().toISOString() }).eq('id', b!.id)).error, null);
  const got = await reminders();
  assert.equal(got.length, 1);
  assert.equal(got[0].data.pedido, b!.id);
  // nova atualização do mesmo pedido não repete o aviso
  await admin.from('bookings').update({ status: 'concluido' }).eq('id', b!.id);
  assert.equal((await reminders()).length, 1);
  // o cliente não recebe esse lembrete
  assert.equal(((await cliente.from('notifications').select('kind').eq('kind', 'mostrar_trabalho')).data ?? []).length, 0);
});
