'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { commerceError } from '@/lib/commerce-shared';
import { waLink } from '@/lib/whatsapp';

/** "Tenho interesse": avisa o lojista. O contato só aparece se ele aceitar. */
export async function showInterest(form: FormData) {
  const id = z.string().uuid().parse(form.get('produto'));
  const supabase = await createClient();
  const { error } = await supabase.rpc('product_interest', { p_product: id });
  redirect(`/comercio/produto/${id}?${error ? `erro=${encodeURIComponent(commerceError(error.message))}` : 'ok=interesse'}`);
}

/** Denúncia em um toque (com motivo). A equipe vê na aba Comércio. */
export async function reportProduct(form: FormData) {
  const id = z.string().uuid().parse(form.get('produto'));
  const reason = z.enum(['proibido', 'golpe', 'falso', 'ofensivo', 'outro']).safeParse(form.get('motivo'));
  if (!reason.success) redirect(`/comercio/produto/${id}?erro=${encodeURIComponent('Escolha o motivo da denúncia.')}#denunciar`);
  const supabase = await createClient();
  const { error } = await supabase.rpc('report_product', { p_product: id, p_reason: reason.data, p_details: String(form.get('detalhes') ?? '').slice(0, 500) });
  redirect(`/comercio/produto/${id}?${error ? `erro=${encodeURIComponent(commerceError(error.message))}` : 'ok=denuncia'}#denunciar`);
}

const Slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60);
const back = (slug: string, k: 'ok' | 'erro', v: string): never => redirect(`/comercio/loja/${slug}?${k}=${encodeURIComponent(v)}`);

/** Seguir ou deixar de seguir uma loja. Não dá ponto. */
export async function followShop(form: FormData) {
  const id = z.string().uuid().parse(form.get('loja'));
  const slug = Slug.parse(form.get('slug'));
  const on = form.get('op') === 'seguir';
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/comercio/loja/${slug}`)}`);
  const { error } = on
    ? await supabase.from('shop_follows').insert({ shop_id: id, user_id: user.id })
    : await supabase.from('shop_follows').delete().eq('shop_id', id).eq('user_id', user.id);
  if (error && error.code !== '23505') back(slug, 'erro', error.code === '23514' ? error.message : 'Não foi possível agora. Tente de novo.');
  redirect(`/comercio/loja/${slug}`);
}

/** Mensagem para a loja: abre (ou retoma) a conversa com a dona. */
export async function messageShop(form: FormData) {
  const owner = z.string().uuid().parse(form.get('dona'));
  const slug = Slug.parse(form.get('slug'));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('start_conversation', { p_user: owner });
  if (error || !data) back(slug, 'erro', 'Não foi possível abrir a conversa agora.');
  redirect(`/mensagens/${data}`);
}

/** WhatsApp protegido: o número só sai do servidor no clique, e só se a loja ligou "mostrar WhatsApp". */
export async function whatsappShop(form: FormData) {
  const id = z.string().uuid().parse(form.get('loja'));
  const slug = Slug.parse(form.get('slug'));
  const supabase = await createClient();
  const [{ data: phone }, { data: shop }] = await Promise.all([
    supabase.rpc('shop_whatsapp', { p_shop: id }),
    supabase.from('shops').select('name').eq('id', id).maybeSingle(),
  ]);
  if (!phone) back(slug, 'erro', 'A loja não deixou o WhatsApp aberto. Mande uma mensagem pelo Próximo.');
  redirect(waLink(String(phone), `Oi! Vi a página ${shop?.name ? `da ${shop.name} ` : ''}no Próximo e queria falar com vocês.`));
}

