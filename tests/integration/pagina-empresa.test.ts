import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 4, entrega 10: página da empresa, seguidores e WhatsApp protegido.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;

test('página da empresa: seguir, contagem, WhatsApp só aberto, bloqueio e capa só na pasta da dona', async () => {
  const lojista = await signIn('lojista');
  const cliente = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [lojistaId, clienteId] = [await uid(lojista), await uid(cliente)];
  const shop = (await admin.from('shops').select('id, whatsapp_open').eq('owner_id', lojistaId).single()).data!;
  await admin.from('shop_follows').delete().eq('shop_id', shop.id).eq('user_id', clienteId);
  try {
    // seguir: a própria pessoa, uma vez; a dona não segue a própria loja; a tabela é de quem segue
    const before = (await cliente.rpc('shop_card', { p_shop: shop.id })).data as { followers: number; following: boolean; whatsapp: boolean };
    assert.equal(before.following, false);
    assert.equal((await cliente.from('shop_follows').insert({ shop_id: shop.id, user_id: clienteId })).error, null);
    assert.equal((await cliente.from('shop_follows').insert({ shop_id: shop.id, user_id: clienteId })).error?.code, '23505');
    assert.ok((await leitor.from('shop_follows').insert({ shop_id: shop.id, user_id: clienteId })).error, 'não segue por outra pessoa');
    assert.ok((await lojista.from('shop_follows').insert({ shop_id: shop.id, user_id: lojistaId })).error, 'dona não segue a própria loja');
    const now = (await cliente.rpc('shop_card', { p_shop: shop.id })).data as { followers: number; following: boolean };
    assert.equal(now.followers, before.followers + 1);
    assert.equal(now.following, true);
    assert.equal((await leitor.from('shop_follows').select('user_id').eq('user_id', clienteId)).data!.length, 0, 'quem segue é privado');

    // WhatsApp protegido: só quando a dona ligou; nunca para quem não tem conta
    assert.equal(shop.whatsapp_open, true);
    assert.equal(before.whatsapp, true);
    assert.match(String((await cliente.rpc('shop_whatsapp', { p_shop: shop.id })).data), /^\d{10,11}$/);
    assert.ok((await anon().rpc('shop_whatsapp', { p_shop: shop.id })).error);
    assert.ok((await anon().rpc('shop_card', { p_shop: shop.id })).error);
    assert.equal((await lojista.from('shops').update({ whatsapp_open: false }).eq('id', shop.id)).error, null);
    assert.equal((await cliente.rpc('shop_whatsapp', { p_shop: shop.id })).data, null);
    await lojista.from('shops').update({ whatsapp_open: true }).eq('id', shop.id);

    // Mensagem: loja ativa pode ser chamada; bloqueio corta Mensagem, WhatsApp e Seguir
    assert.equal((await leitor.rpc('can_message', { p_user: lojistaId })).data, true);
    await cliente.from('shop_follows').delete().eq('shop_id', shop.id).eq('user_id', clienteId);
    await admin.from('user_blocks').insert({ blocker_id: lojistaId, blocked_id: clienteId });
    assert.equal((await cliente.rpc('can_message', { p_user: lojistaId })).data, false);
    assert.equal((await cliente.rpc('shop_whatsapp', { p_shop: shop.id })).data, null);
    assert.equal(((await cliente.rpc('shop_card', { p_shop: shop.id })).data as { blocked: boolean }).blocked, true);
    assert.ok((await cliente.from('shop_follows').insert({ shop_id: shop.id, user_id: clienteId })).error);
    await admin.from('user_blocks').delete().eq('blocker_id', lojistaId).eq('blocked_id', clienteId);

    // capa só na pasta da dona; descrição longa com limite e filtro de palavras
    assert.ok((await lojista.from('shops').update({ cover_path: `${clienteId}/shopcover-x.webp` }).eq('id', shop.id)).error);
    assert.equal((await lojista.from('shops').update({ cover_path: `${lojistaId}/shopcover-x.webp` }).eq('id', shop.id)).error, null);
    assert.ok((await lojista.from('shops').update({ about_long: 'a'.repeat(1501) }).eq('id', shop.id)).error);
    assert.ok((await cliente.from('shops').update({ about_long: 'invadido' }).eq('id', shop.id)).error === null
      && (await admin.from('shops').select('about_long').eq('id', shop.id).single()).data!.about_long !== 'invadido', 'outra pessoa não edita');
    // loja pausada: ninguém começa a seguir
    await admin.from('shops').update({ status: 'pausada' }).eq('id', shop.id);
    assert.ok((await cliente.from('shop_follows').insert({ shop_id: shop.id, user_id: clienteId })).error);
  } finally {
    await admin.from('shops').update({ status: 'ativa', cover_path: null }).eq('id', shop.id);
    await admin.from('user_blocks').delete().eq('blocker_id', lojistaId).eq('blocked_id', clienteId);
  }
});
