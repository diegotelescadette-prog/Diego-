import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 4, entrega 11: novidades da loja no feed e avaliações da loja.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const old = (id: string) => admin.from('member_accounts').update({ created_at: new Date(Date.now() - 30 * 864e5).toISOString() }).eq('user_id', id);

test('novidade da loja: só a dona, só publicação comum, e aparece no Seguindo de quem segue a loja', async () => {
  const lojista = await signIn('lojista');
  const leitor = await signIn('leitor');
  const empresa = await signIn('empresa');
  const [lojistaId, leitorId] = [await uid(lojista), await uid(leitor)];
  const shop = (await admin.from('shops').select('id').eq('owner_id', lojistaId).single()).data!.id as string;
  const other = (await admin.from('shops').select('id').neq('owner_id', lojistaId).limit(1).single()).data!.id as string;
  // só a dona publica em nome da loja, e só "dia a dia"
  const ok = await lojista.from('posts').insert({ author_id: lojistaId, kind: 'dia_a_dia', body: 'Novidade de teste da loja, com bolo novo.', shop_id: shop }).select('id').single();
  assert.equal(ok.error, null);
  assert.ok((await lojista.from('posts').insert({ author_id: lojistaId, kind: 'dia_a_dia', body: 'Tentando usar a loja de outra pessoa aqui.', shop_id: other })).error);
  assert.ok((await empresa.from('posts').insert({ author_id: await uid(empresa), kind: 'pedido', body: 'Pedido em nome da loja não pode existir.', shop_id: other })).error);
  // Seguindo: o leitor segue a loja (e não é conexão da dona)
  const ids = async () => ((await leitor.rpc('feed_v5', { p_mode: 'seguindo', p_city_slug: 'campo-grande-ms', p_limit: 50 })).data ?? []).map((r: { id: string }) => r.id);
  await admin.from('shop_follows').delete().eq('shop_id', shop).eq('user_id', leitorId);
  assert.equal((await ids()).includes(ok.data!.id), false);
  await admin.from('shop_follows').insert({ shop_id: shop, user_id: leitorId });
  assert.equal((await ids()).includes(ok.data!.id), true);
  await admin.from('posts').delete().eq('id', ok.data!.id);
});

test('avaliação da loja: regras de quem avalia, uma por pessoa, resposta da dona, denúncia e bloqueio', async () => {
  const lojista = await signIn('lojista');
  const leitor = await signIn('leitor');
  const cliente = await signIn('cliente');
  const [lojistaId, leitorId, clienteId] = [await uid(lojista), await uid(leitor), await uid(cliente)];
  const shop = (await admin.from('shops').select('id').eq('owner_id', lojistaId).single()).data!.id as string;
  await admin.from('shop_reviews').delete().eq('shop_id', shop).eq('author_id', leitorId);
  try {
    // conta nova não avalia; a dona não avalia a própria loja; estrelas de 1 a 5
    await admin.from('member_accounts').update({ created_at: new Date().toISOString() }).eq('user_id', leitorId);
    assert.ok((await leitor.rpc('write_shop_review', { p_shop: shop, p_rating: 5, p_body: null })).error, 'conta nova');
    await old(leitorId); await old(lojistaId);
    assert.ok((await lojista.rpc('write_shop_review', { p_shop: shop, p_rating: 5, p_body: null })).error, 'dona');
    assert.ok((await leitor.rpc('write_shop_review', { p_shop: shop, p_rating: 6, p_body: null })).error, '6 estrelas');
    assert.equal((await leitor.rpc('write_shop_review', { p_shop: shop, p_rating: 4, p_body: 'Atendimento bom.' })).error, null);
    // editar não duplica
    assert.equal((await leitor.rpc('write_shop_review', { p_shop: shop, p_rating: 3, p_body: 'Mudei de ideia.' })).error, null);
    const mine = (await admin.from('shop_reviews').select('id, rating').eq('shop_id', shop).eq('author_id', leitorId));
    assert.equal(mine.data!.length, 1);
    assert.equal(mine.data![0].rating, 3);
    const rid = mine.data![0].id as string;
    // aviso para a dona
    const { data: n } = await admin.from('notifications').select('kind').eq('user_id', lojistaId).eq('kind', 'avaliacao_loja');
    assert.ok((n ?? []).length >= 1);
    // tabela fechada; leitura pela função; sem conta não chama
    const direct = await cliente.from('shop_reviews').select('id').eq('shop_id', shop);
    assert.ok(direct.error || direct.data!.length === 0, 'tabela fechada');
    const list = (await cliente.rpc('shop_reviews_of', { p_shop: shop })).data as { id: string }[];
    assert.ok(list.some((r) => r.id === rid));
    assert.ok((await anon().rpc('shop_reviews_of', { p_shop: shop })).error);
    // só a dona responde
    assert.ok((await cliente.rpc('reply_shop_review', { p_review: rid, p_reply: 'Não sou a dona.' })).error);
    assert.equal((await lojista.rpc('reply_shop_review', { p_review: rid, p_reply: 'Obrigada pelo retorno!' })).error, null);
    // bloqueio entre quem vê e quem escreveu esconde a avaliação
    await admin.from('user_blocks').insert({ blocker_id: leitorId, blocked_id: clienteId });
    assert.equal(((await cliente.rpc('shop_reviews_of', { p_shop: shop })).data as { id: string }[]).some((r) => r.id === rid), false);
    await admin.from('user_blocks').delete().eq('blocker_id', leitorId).eq('blocked_id', clienteId);
    // quem escreveu não denuncia a própria; 3 denúncias deixam em análise; a equipe decide
    assert.ok((await leitor.rpc('report_shop_review', { p_review: rid, p_reason: 'falsa' })).error);
    const reporters = ['cliente', 'empresa', 'candidata'];
    for (const r of reporters) assert.equal((await (await signIn(r)).rpc('report_shop_review', { p_review: rid, p_reason: 'spam' })).error, null);
    assert.equal((await admin.from('shop_reviews').select('status').eq('id', rid).single()).data!.status, 'em_analise');
    const avg = ((await cliente.rpc('shop_rating', { p_shop: shop })).data as { total: number }[])[0];
    assert.equal(((await cliente.rpc('shop_reviews_of', { p_shop: shop })).data as { id: string }[]).some((r) => r.id === rid), false, 'fora do ar');
    assert.ok(Number(avg.total) >= 0);
    assert.ok((await cliente.rpc('admin_shop_review_action', { p_id: rid, p_op: 'manter' })).error, 'só equipe');
    // apagar a própria
    assert.equal((await leitor.rpc('delete_my_shop_review', { p_shop: shop })).error, null);
    assert.equal((await admin.from('shop_reviews').select('id').eq('id', rid)).data!.length, 0);
  } finally {
    await admin.from('shop_reviews').delete().eq('shop_id', shop).eq('author_id', leitorId);
  }
});
