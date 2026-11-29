import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn, viewer } from './helpers.ts';

const reseed = () => execSync('npm run -s seed:demo', { stdio: 'ignore' });
before(reseed);
after(reseed);

const uid = async (c: Awaited<ReturnType<typeof signIn>>) => (await c.auth.getUser()).data.user!.id;
const svc = async (slug: string) => (await admin.from('services').select('id').eq('slug', slug).single()).data!.id as number;

/** Pedido concluído do cliente com o Carlos (montado direto pela equipe, para o teste). */
async function doneBooking(clientId: string, carlos: string) {
  const pkg = (await admin.from('service_packages').select('id, service_id').eq('slug', 'desentupir-pia').single()).data!;
  const { id: hood, city_id: city } = (await admin.from('neighborhoods').select('id, city_id').eq('slug', 'centro').single()).data!;
  const { data, error } = await admin.from('bookings').insert({
    client_id: clientId, provider_id: carlos, city_id: city, service_id: pkg.service_id, neighborhood_id: hood, payment_method: 'dinheiro_na_entrega',
    scheduled_date: new Date().toISOString().slice(0, 10), time_slot: 'manha', total_cents: 12000, status: 'concluido', completed_at: new Date().toISOString(),
  }).select('id').single();
  assert.equal(error, null, error?.message);
  return data!.id as string;
}

test('prestador marca o cliente de um pedido; só o cliente confirma e avalia; a avaliação aparece no post e no perfil', async () => {
  const carlos = await signIn('prestador-carlos');
  const cliente = await signIn('cliente');
  const empresa = await signIn('empresa');
  const carlosId = await uid(carlos);
  const post = (await admin.from('posts').select('id').eq('author_id', carlosId).eq('kind', 'trabalho').limit(1).single()).data!.id as string;
  const booking = await doneBooking(await uid(cliente), carlosId);

  // só quem publicou marca, e só com pedido concluído dele
  assert.match((await cliente.rpc('tag_client', { p_post: post, p_booking: booking })).error?.message ?? '', /not_allowed/);
  assert.ok((await anon().rpc('tag_client', { p_post: post, p_booking: booking })).error);
  const { data: list } = await carlos.rpc('taggable_clients');
  assert.ok((list as { booking_id: string }[]).some((r) => r.booking_id === booking));
  const { data: token, error } = await carlos.rpc('tag_client', { p_post: post, p_booking: booking });
  assert.equal(error, null);
  assert.match(token as string, /^[0-9a-f]{32}$/);

  // o cliente é avisado; outras contas não veem a marcação pendente nem usam o link
  const { data: notes } = await cliente.from('notifications').select('kind, data').eq('kind', 'marcado');
  assert.equal((notes ?? []).length, 1);
  assert.equal((notes![0].data as { token: string }).token, token);
  assert.equal((await empresa.from('post_client_tags').select('post_id').eq('post_id', post)).data!.length, 0);
  assert.equal(((await (await viewer()).rpc('post_client_reviews', { p_posts: [post] })).data as unknown[]).length, 0);
  assert.match((await empresa.rpc('open_client_tag', { p_token: token })).error?.message ?? '', /not_allowed/);
  assert.match((await empresa.rpc('answer_client_tag', { p_token: token, p_accept: true, p_rating: 1 })).error?.message ?? '', /not_allowed/);
  // o prestador vê a própria marcação como pendente
  assert.equal(((await carlos.rpc('post_client_reviews', { p_posts: [post] })).data as { status: string }[])[0].status, 'pendente');

  // o cliente abre, a nota é obrigatória, e avalia
  const opened = (await cliente.rpc('open_client_tag', { p_token: token })).data as { status: string; provider_name: string };
  assert.equal(opened.status, 'pendente');
  assert.match(opened.provider_name, /Carlos/);
  assert.match((await cliente.rpc('answer_client_tag', { p_token: token, p_accept: true, p_rating: 7 })).error?.message ?? '', /invalid_rating/);
  assert.equal((await cliente.rpc('answer_client_tag', { p_token: token, p_accept: true, p_rating: 4, p_comment: 'Resolveu rápido.' })).data, 'confirmado');
  assert.match((await cliente.rpc('answer_client_tag', { p_token: token, p_accept: false })).error?.message ?? '', /already_answered/);
  assert.match((await carlos.rpc('tag_client', { p_post: post, p_booking: null })).error?.message ?? '', /already_tagged/);

  // todos veem no post o nome público do cliente, a nota e o comentário (nunca o link)
  const seen = ((await (await viewer()).rpc('post_client_reviews', { p_posts: [post] })).data as { client_name: string; rating: number; comment: string }[])[0];
  assert.equal(seen.rating, 4);
  assert.equal(seen.comment, 'Resolveu rápido.');
  assert.ok(seen.client_name.length > 1);
  assert.ok(!('token' in seen));
  const sum = (await (await viewer()).rpc('provider_client_reviews', { p_provider: carlosId })).data as { total: number; media: number };
  assert.equal(Number(sum.total), 1);
  assert.equal(Number(sum.media), 4);
  // o prestador recebe "avaliou seu trabalho"
  const { data: av } = await carlos.from('notifications').select('data').eq('kind', 'avaliacao');
  assert.equal((av![0].data as { nota: number }).nota, 4);
  // ninguém escreve direto na tabela
  assert.ok((await carlos.from('post_client_tags').update({ rating: 5 }).eq('post_id', post)).error
    || (await admin.from('post_client_tags').select('rating').eq('post_id', post).single()).data!.rating === 4);
});

test('link de convite: quem abre primeiro vira o cliente; pode recusar; o prestador não avalia o próprio trabalho', async () => {
  const carlos = await signIn('prestador-carlos');
  const carlosId = await uid(carlos);
  const { data: post, error: pe } = await carlos.from('posts')
    .insert({ author_id: carlosId, kind: 'trabalho', service_id: await svc('encanador'), body: 'Troca de sifão para um cliente de fora do app.' })
    .select('id').single();
  assert.equal(pe, null, pe?.message);
  const { data: token } = await carlos.rpc('tag_client', { p_post: post!.id, p_booking: null });
  assert.match((await carlos.rpc('open_client_tag', { p_token: token })).error?.message ?? '', /own_post/);
  const leitor = await viewer();
  assert.equal(((await leitor.rpc('open_client_tag', { p_token: token })).data as { status: string }).status, 'pendente');
  const cliente = await signIn('cliente');
  assert.match((await cliente.rpc('open_client_tag', { p_token: token })).error?.message ?? '', /not_allowed/);
  assert.equal((await leitor.rpc('answer_client_tag', { p_token: token, p_accept: false })).data, 'recusado');
  assert.equal(((await cliente.rpc('post_client_reviews', { p_posts: [post!.id] })).data as unknown[]).length, 0);
  // recusada não se desfaz, mas o prestador pode criar um link novo
  assert.match((await carlos.rpc('untag_client', { p_post: post!.id })).error?.message ?? '', /not_allowed/);
  const { data: token2 } = await carlos.rpc('tag_client', { p_post: post!.id, p_booking: null });
  assert.notEqual(token2, token);
  assert.equal((await carlos.rpc('untag_client', { p_post: post!.id })).error, null);
  assert.match((await leitor.rpc('open_client_tag', { p_token: token2 })).error?.message ?? '', /not_found/);
});

test('só publicação de trabalho tem cliente marcado', async () => {
  const carlos = await signIn('prestador-carlos');
  const { data: post } = await carlos.from('posts').insert({ author_id: await uid(carlos), kind: 'dia_a_dia', body: 'Bom dia, Campo Grande!' }).select('id').single();
  assert.match((await carlos.rpc('tag_client', { p_post: post!.id, p_booking: null })).error?.message ?? '', /not_a_work_post/);
});
