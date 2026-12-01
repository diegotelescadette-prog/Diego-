'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { commerceError } from '@/lib/commerce-shared';
import { waLink } from '@/lib/whatsapp';
import { track } from '@/lib/usage';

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
  const { data: owner } = await supabase.from('shops').select('owner_id').eq('id', id).maybeSingle();
  if (owner?.owner_id) await track('contato_loja', { ownerId: owner.owner_id as string });
  redirect(waLink(String(phone), `Oi! Vi a página ${shop?.name ? `da ${shop.name} ` : ''}no Próximo e queria falar com vocês.`));
}

// ------------------------------------------------------------ V5, Fase 4: avaliações da loja
export type ReviewResult = { ok: boolean; message?: string };
const Uuid = z.string().uuid();
const known = (e: { message: string; code?: string } | null, fallback: string) =>
  !e ? undefined : (e.code === '23514' || e.code === '54000' || e.code === '42501') && !/not_allowed/.test(e.message) ? e.message : fallback;

/** Escreve ou edita a própria avaliação (1 a 5 estrelas e comentário opcional). */
export async function writeShopReview(shopId: string, rating: number, body: string): Promise<ReviewResult> {
  if (!Uuid.safeParse(shopId).success || !Number.isInteger(rating) || rating < 1 || rating > 5) return { ok: false, message: 'Escolha de 1 a 5 estrelas.' };
  if (body.length > 500) return { ok: false, message: 'O comentário pode ter até 500 letras.' };
  const { error } = await (await createClient()).rpc('write_shop_review', { p_shop: shopId, p_rating: rating, p_body: body });
  if (error) return { ok: false, message: known(error, 'Não foi possível salvar a avaliação agora.') };
  revalidatePath('/comercio/loja/[slug]', 'page');
  return { ok: true, message: 'Avaliação publicada. Obrigado!' };
}

export async function deleteMyShopReview(shopId: string): Promise<ReviewResult> {
  if (!Uuid.safeParse(shopId).success) return { ok: false };
  const { error } = await (await createClient()).rpc('delete_my_shop_review', { p_shop: shopId });
  revalidatePath('/comercio/loja/[slug]', 'page');
  return error ? { ok: false, message: 'Não foi possível apagar agora.' } : { ok: true };
}

/** A dona responde uma avaliação. */
export async function replyShopReview(reviewId: string, reply: string): Promise<ReviewResult> {
  if (!Uuid.safeParse(reviewId).success) return { ok: false };
  const { error } = await (await createClient()).rpc('reply_shop_review', { p_review: reviewId, p_reply: reply.trim() });
  if (error) return { ok: false, message: known(error, 'Não foi possível responder agora.') };
  revalidatePath('/comercio/loja/[slug]', 'page');
  return { ok: true };
}

export async function reportShopReview(reviewId: string, reason: string): Promise<ReviewResult> {
  if (!Uuid.safeParse(reviewId).success) return { ok: false };
  const { error } = await (await createClient()).rpc('report_shop_review', { p_review: reviewId, p_reason: reason });
  return error ? { ok: false, message: 'Não foi possível enviar a denúncia.' } : { ok: true, message: 'Denúncia enviada. A equipe vai analisar, e quem denuncia não é identificado.' };
}

/** Equipe: manter ou remover uma avaliação denunciada. */
export async function adminShopReviewAction(form: FormData) {
  const id = String(form.get('id') ?? '');
  const op = String(form.get('op') ?? '');
  if (!Uuid.safeParse(id).success || !['remover', 'manter'].includes(op)) return;
  await (await createClient()).rpc('admin_shop_review_action', { p_id: id, p_op: op, p_note: String(form.get('note') ?? '') });
  revalidatePath('/admin');
}
