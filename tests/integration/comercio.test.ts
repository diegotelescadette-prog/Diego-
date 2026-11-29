import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn, viewer } from './helpers.ts';

const reseed = () => execSync('npm run -s seed:demo', { stdio: 'ignore' });
before(reseed);
after(async () => {
  await admin.from('app_settings').upsert({ key: 'comercio_limites', value: { ativos: 30, por_dia: 10 } });
  reseed();
});

const uid = async (c: Awaited<ReturnType<typeof signIn>>) => (await c.auth.getUser()).data.user!.id;
const shopOf = async (slug: string) => (await admin.from('shops').select('id, owner_id').eq('slug', slug).single()).data!;
const productOf = async (title: string) => (await admin.from('products').select('id, shop_id').eq('title', title).single()).data!;

test('vitrine: busca, filtros, selo da loja conferida e fotos só pelo servidor', async () => {
  const v = await viewer();
  const { data: all } = await v.rpc('commerce_search', {});
  const rows = all as { title: string; price_cents: number | null; verified: boolean; shop_slug: string; cover: string | null; total: number }[];
  assert.equal(Number(rows[0].total), 5);
  assert.ok(rows.every((r) => r.cover));
  assert.ok(rows.filter((r) => r.shop_slug === 'casa-e-obra-demo').every((r) => r.verified), 'empresa conferida = loja verificada');
  assert.ok(rows.filter((r) => r.shop_slug === 'doces-da-bia-demo').every((r) => !r.verified));
  const q = (await v.rpc('commerce_search', { p_q: 'brigadeiro' })).data as { title: string }[];
  assert.deepEqual(q.map((r) => r.title), ['Caixa com 20 brigadeiros gourmet']);
  const cat = (await v.rpc('commerce_search', { p_category: 'construcao' })).data as { title: string }[];
  assert.deepEqual(cat.map((r) => r.title), ['Argamassa AC-II saco de 20 kg']);
  const faixa = (await v.rpc('commerce_search', { p_min: 1000, p_max: 4000 })).data as { price_cents: number }[];
  assert.ok(faixa.length >= 3 && faixa.every((r) => r.price_cents >= 1000 && r.price_cents <= 4000));
  // leitura direta (página do produto): anúncio no ar aparece para qualquer conta
  assert.equal(((await v.from('products').select('id').eq('title', 'Bolo de pote de ninho com morango')).data ?? []).length, 1);
  assert.equal(((await v.from('product_media').select('path').limit(1)).data ?? []).length, 1);
  // sem conta não vê nada; fotos não ficam públicas no bucket
  assert.ok((await anon().rpc('commerce_search', {})).error);
  const { data: anonShops } = await anon().from('shops').select('id');
  assert.equal((anonShops ?? []).length, 0);
  const path = rows[0].cover!;
  const { error: dl } = await v.storage.from('product-media').download(path);
  assert.ok(dl, 'bucket privado: sem link assinado não baixa');
});

test('interesse: o telefone só aparece depois que o vendedor aceita, e só para os dois', async () => {
  const bia = await signIn('lojista');
  const cliente = await signIn('cliente');
  const leitor = await viewer();
  const clienteId = await uid(cliente);
  const bolo = await productOf('Bolo de pote de ninho com morango');

  assert.match((await bia.rpc('product_interest', { p_product: bolo.id })).error?.message ?? '', /own_product/);
  assert.equal((await cliente.rpc('product_interest', { p_product: bolo.id })).data, 'ok');
  assert.equal((await cliente.rpc('product_interest', { p_product: bolo.id })).data, 'ja');
  // ninguém escreve direto na tabela (nem para se aceitar)
  assert.ok((await cliente.from('product_interests').update({ status: 'aceito' }).eq('product_id', bolo.id)).error
    || ((await admin.from('product_interests').select('status').eq('product_id', bolo.id).eq('buyer_id', clienteId).single()).data!.status === 'pendente'));

  // antes do aceite: nenhum telefone
  assert.equal(((await cliente.rpc('interest_contact', { p_product: bolo.id, p_buyer: clienteId })).data as unknown[]).length, 0);
  assert.equal(((await bia.rpc('interest_contact', { p_product: bolo.id, p_buyer: clienteId })).data as unknown[]).length, 0);
  // a lojista é avisada e vê o interessado pelo nome público
  const { data: notes } = await bia.from('notifications').select('data').eq('kind', 'interesse');
  assert.equal((notes![0].data as { produto: string }).produto, bolo.id);
  const list = (await bia.rpc('product_interested', { p_product: bolo.id })).data as { buyer_id: string; buyer_name: string; status: string }[];
  assert.equal(list[0].buyer_name, 'Ana Cliente (demo)');
  assert.equal(((await leitor.rpc('product_interested', { p_product: bolo.id })).data as unknown[]).length, 0);
  assert.match((await leitor.rpc('answer_interest', { p_product: bolo.id, p_buyer: clienteId, p_accept: true })).error?.message ?? '', /not_allowed/);

  assert.equal((await bia.rpc('answer_interest', { p_product: bolo.id, p_buyer: clienteId, p_accept: true })).data, 'aceito');
  const c1 = ((await cliente.rpc('interest_contact', { p_product: bolo.id, p_buyer: clienteId })).data as { seller_phone: string; buyer_phone: string }[])[0];
  const c2 = ((await bia.rpc('interest_contact', { p_product: bolo.id, p_buyer: clienteId })).data as { seller_phone: string; buyer_phone: string }[])[0];
  assert.match(c1.seller_phone, /^\d{10,11}$/);
  assert.equal(c2.buyer_phone, c1.buyer_phone);
  assert.equal(((await leitor.rpc('interest_contact', { p_product: bolo.id, p_buyer: clienteId })).data as unknown[]).length, 0);
  const { data: ok } = await cliente.from('notifications').select('data').eq('kind', 'interesse_aceito');
  assert.equal((ok![0].data as { produto: string }).produto, bolo.id);

  // esgotado não recebe interesse novo
  await bia.from('products').update({ available: false }).eq('id', bolo.id);
  assert.match((await leitor.rpc('product_interest', { p_product: bolo.id })).error?.message ?? '', /unavailable/);
});

test('regras do anúncio: dono, itens proibidos, limites configuráveis e loja pausada', async () => {
  const bia = await signIn('lojista');
  const cliente = await signIn('cliente');
  const shop = await shopOf('doces-da-bia-demo');
  const base = { shop_id: shop.id, description: 'Feito em casa.', category: 'comida', condition: 'novo', price_cents: 1000 };

  // outra conta não anuncia na loja dos outros
  assert.ok((await cliente.from('products').insert({ ...base, title: 'Pão de mel' })).error);
  // itens proibidos e pedido de pagamento adiantado
  assert.match((await bia.from('products').insert({ ...base, title: 'Rivotril sem receita' })).error?.message ?? '', /não permitido/);
  assert.match((await bia.from('products').insert({ ...base, title: 'Bolo de cenoura', description: 'Só com pix antecipado.' })).error?.message ?? '', /pagamento adiantado/);
  assert.match((await bia.from('products').insert({ ...base, title: 'Filhote de papagaio' })).error?.message ?? '', /animal silvestre/);

  // limite de novos por dia (a equipe muda; a loja já criou 3 hoje)
  const adm = await signIn('admin');
  assert.match((await cliente.rpc('admin_set_commerce_limits', { p_active: 30, p_daily: 4 })).error?.message ?? '', /not_allowed/);
  assert.equal((await adm.rpc('admin_set_commerce_limits', { p_active: 30, p_daily: 4 })).error, null);
  // o app grava e lê o id de volta (insert ... returning passa pela regra de leitura)
  const { data: pudim, error: pe } = await bia.from('products').insert({ ...base, title: 'Pudim de leite' }).select('id').single();
  assert.equal(pe, null, pe?.message);
  assert.ok(pudim!.id);
  assert.match((await bia.from('products').insert({ ...base, title: 'Quindim' })).error?.message ?? '', /Limite de 4 anúncios novos por dia/);
  // limite de ativos ao mesmo tempo
  assert.equal((await adm.rpc('admin_set_commerce_limits', { p_active: 4, p_daily: 100 })).error, null);
  assert.match((await bia.from('products').insert({ ...base, title: 'Quindim' })).error?.message ?? '', /já tem 4 anúncios ativos/);
  assert.ok((await adm.rpc('admin_set_commerce_limits', { p_active: 0, p_daily: 10 })).error, 'valores fora da faixa');
  await adm.rpc('admin_set_commerce_limits', { p_active: 30, p_daily: 10 });

  // a lojista não muda a situação da própria loja; a equipe pausa e a loja some da vitrine
  await bia.from('shops').update({ status: 'pausada' }).eq('id', shop.id);
  await bia.from('shops').update({ about: 'Doces caseiros, agora com encomendas para festas.' }).eq('id', shop.id);
  const s1 = (await admin.from('shops').select('status, about').eq('id', shop.id).single()).data!;
  assert.equal(s1.status, 'ativa');
  assert.match(s1.about!, /festas/);
  assert.equal((await adm.rpc('admin_set_shop_status', { p_shop: shop.id, p_status: 'pausada', p_note: 'Teste' })).error, null);
  const vis = (await (await viewer()).rpc('commerce_search', {})).data as { shop_slug: string }[];
  assert.ok(!vis.some((r) => r.shop_slug === 'doces-da-bia-demo'));
  assert.match((await bia.from('products').insert({ ...base, title: 'Quindim' })).error?.message ?? '', /pausada/);
  assert.ok(((await bia.from('products').select('id').eq('shop_id', shop.id)).data ?? []).length > 0, 'a dona ainda vê os próprios anúncios');
  await adm.rpc('admin_set_shop_status', { p_shop: shop.id, p_status: 'ativa', p_note: null });
});

test('denúncia: uma por pessoa, fila do admin, produto removido não volta pela mão do vendedor', async () => {
  const empresa = await signIn('empresa');
  const cliente = await signIn('cliente');
  const leitor = await viewer();
  const adm = await signIn('admin');
  const furadeira = await productOf('Furadeira de impacto 650 W');

  assert.equal((await cliente.rpc('report_product', { p_product: furadeira.id, p_reason: 'golpe', p_details: 'Pediu sinal no pix.' })).error, null);
  assert.equal((await cliente.rpc('report_product', { p_product: furadeira.id, p_reason: 'falso', p_details: null })).error, null);
  assert.equal((await leitor.rpc('report_product', { p_product: furadeira.id, p_reason: 'golpe', p_details: null })).error, null);
  assert.ok((await leitor.rpc('report_product', { p_product: furadeira.id, p_reason: 'inventado', p_details: null })).error);
  assert.equal(((await cliente.rpc('admin_commerce_reports')).data as unknown[]).length, 0, 'só a equipe vê a fila');
  const queue = (await adm.rpc('admin_commerce_reports')).data as { product_id: string; reports: number; reasons: string[] }[];
  const row = queue.find((r) => r.product_id === furadeira.id)!;
  assert.equal(Number(row.reports), 2, 'uma denúncia por pessoa');
  assert.deepEqual([...row.reasons].sort(), ['falso', 'golpe']);

  assert.match((await cliente.rpc('admin_remove_product', { p_product: furadeira.id, p_note: 'x' })).error?.message ?? '', /not_allowed/);
  assert.equal((await adm.rpc('admin_remove_product', { p_product: furadeira.id, p_note: 'Golpe confirmado' })).error, null);
  assert.equal(((await adm.rpc('admin_commerce_reports')).data as { product_id: string }[]).filter((r) => r.product_id === furadeira.id).length, 0);
  assert.equal((await leitor.from('products').select('id').eq('id', furadeira.id)).data!.length, 0);
  await empresa.from('products').update({ status: 'publicado', removed_note: null }).eq('id', furadeira.id);
  const p = (await admin.from('products').select('status, removed_note').eq('id', furadeira.id).single()).data!;
  assert.equal(p.status, 'removido');
  assert.equal(p.removed_note, 'Golpe confirmado');
  const { data: log } = await admin.from('moderation_log').select('action').eq('target_id', furadeira.id);
  assert.ok(log!.some((l) => l.action === 'remover_produto'));
});

test('novidade na loja: o post traz o produto, e só o dono liga um produto ao post', async () => {
  const bia = await signIn('lojista');
  const cliente = await signIn('cliente');
  const brig = await productOf('Caixa com 20 brigadeiros gourmet');
  const { data: post, error } = await bia.from('posts').insert({ author_id: await uid(bia), kind: 'dia_a_dia', product_id: brig.id, body: 'Novidade na loja!' }).select('id').single();
  assert.equal(error, null, error?.message);
  const card = ((await (await viewer()).rpc('post_products', { p_posts: [post!.id] })).data as { title: string; shop_slug: string; cover: string | null }[])[0];
  assert.equal(card.title, 'Caixa com 20 brigadeiros gourmet');
  assert.equal(card.shop_slug, 'doces-da-bia-demo');
  assert.ok(card.cover);
  assert.match((await cliente.from('posts').insert({ author_id: await uid(cliente), kind: 'dia_a_dia', product_id: brig.id, body: 'Olha isso' })).error?.message ?? '', /not_allowed/);
});

test('fotos: até 6 por produto, só da pasta da própria conta', async () => {
  const bia = await signIn('lojista');
  const biaId = await uid(bia);
  const torta = await productOf('Torta salgada de frango para 10 pessoas');
  assert.ok((await bia.from('product_media').insert({ product_id: torta.id, path: `00000000-0000-0000-0000-000000000000/product-x.webp`, sort: 1 })).error);
  for (let i = 1; i < 6; i++) {
    const { error } = await bia.from('product_media').insert({ product_id: torta.id, path: `${biaId}/product-teste-${i}.webp`, sort: i });
    assert.equal(error, null, error?.message);
  }
  assert.match((await bia.from('product_media').insert({ product_id: torta.id, path: `${biaId}/product-teste-7.webp`, sort: 7 })).error?.message ?? '', /Até 6 fotos/);
});
