'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { slugify } from '@/lib/validation';
import { commerceError, isCategory, parsePrice } from '@/lib/commerce-shared';
import { normalizeInstagram } from '@/lib/instagram';
import { hitLimit } from '@/lib/rate-limit';

export type ShopState = { error?: string; values?: Record<string, string> } | null;

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Cria ou atualiza a loja da própria conta. */
export async function saveShop(_: ShopState, form: FormData): Promise<ShopState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/entrar?next=/minha-loja');
  const values = Object.fromEntries(['nome', 'categoria', 'bairro', 'horario', 'sobre', 'sobre_longo', 'endereco', 'instagram'].map((k) => [k, text(form, k)]));
  const name = values.nome;
  const delivery = form.get('entrega') === '1';
  const pickup = form.get('retirada') === '1';
  const logo = text(form, 'logo');
  const cover = text(form, 'capa');
  const dropCover = form.get('tirar_capa') === '1';
  const whatsapp = form.get('whatsapp') === '1';
  if (name.length < 2 || name.length > 60) return { error: 'Informe o nome da loja (2 a 60 letras).', values };
  if (!isCategory(values.categoria)) return { error: 'Escolha a categoria da loja.', values };
  if (!delivery && !pickup) return { error: 'Marque se a loja entrega, se tem retirada, ou os dois.', values };
  if (values.horario.length > 120) return { error: 'O horário pode ter até 120 letras.', values };
  if (values.sobre.length > 400) return { error: 'A descrição pode ter até 400 letras.', values };
  if (values.sobre_longo.length > 1500) return { error: 'A apresentação completa pode ter até 1.500 letras.', values };
  if (values.endereco.length > 160) return { error: 'O endereço pode ter até 160 letras.', values };
  const ig = normalizeInstagram(values.instagram);
  if (ig.error) return { error: ig.error, values };
  if (logo && !logo.startsWith(`${user.id}/product-`)) return { error: 'Envie a logo de novo.', values };
  if (cover && !cover.startsWith(`${user.id}/shopcover-`)) return { error: 'Envie a capa de novo.', values };
  const hood = Number(values.bairro) || null;
  const row = {
    name, category: values.categoria, neighborhood_id: hood, delivery, pickup,
    hours: values.horario || null, about: values.sobre || null, ...(logo ? { logo_path: logo } : {}),
    about_long: values.sobre_longo || null, address_public: values.endereco || null, whatsapp_open: whatsapp, instagram: ig.value,
    ...(cover ? { cover_path: cover } : dropCover ? { cover_path: null } : {}),
  };
  const { data: mine } = await supabase.from('shops').select('id, cover_path').eq('owner_id', user.id).maybeSingle();
  if (mine) {
    const { error } = await supabase.from('shops').update(row).eq('id', mine.id);
    if (error) return { error: commerceError(error.message), values };
    // capa trocada ou tirada: apaga o arquivo antigo
    if (mine.cover_path && (cover || dropCover) && mine.cover_path !== cover) await supabase.storage.from('product-media').remove([mine.cover_path]);
  } else {
    const base = slugify(name) || 'loja';
    let error = null;
    for (let i = 0; i < 5; i++) {
      const slug = i === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`;
      ({ error } = await supabase.from('shops').insert({ ...row, owner_id: user.id, slug: slug.length < 3 ? `${slug}-loja` : slug }));
      if (!error || !(error.code === '23505' && error.message.includes('slug'))) break;
    }
    if (error) return { error: commerceError(error.message), values };
  }
  revalidatePath('/minha-loja');
  redirect('/minha-loja?ok=loja');
}

const ProductInput = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(3, 'O título precisa de pelo menos 3 letras.').max(80, 'O título pode ter até 80 letras.'),
  price: z.string().max(20),
  description: z.string().max(1000, 'A descrição pode ter até 1.000 letras.'),
  category: z.string(),
  condition: z.enum(['novo', 'usado']),
  available: z.boolean(),
  photos: z.array(z.string()).max(6),
});
export type ProductInputT = z.infer<typeof ProductInput>;

/** Cria ou edita um anúncio. As fotos novas já foram enviadas para a pasta da conta; a lista final define a ordem. */
export async function saveProduct(raw: ProductInputT): Promise<{ ok?: true; id?: string; error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Entre na sua conta.' };
  const parsed = ProductInput.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Confira os campos.' };
  const p = parsed.data;
  if (!isCategory(p.category)) return { error: 'Escolha a categoria do produto.' };
  const price = parsePrice(p.price);
  if (price === undefined) return { error: 'Preço inválido. Use, por exemplo, 25 ou 25,90. Deixe vazio para "a combinar".' };
  if (!p.photos.length) return { error: 'Adicione pelo menos uma foto do produto.' };
  if (p.photos.some((ph) => !ph.startsWith(`${user.id}/product-`))) return { error: 'Envie as fotos de novo.' };
  const { data: shop } = await supabase.from('shops').select('id').eq('owner_id', user.id).maybeSingle();
  if (!shop) return { error: 'Crie a sua loja antes de anunciar.' };
  const row = { title: p.title, price_cents: price, description: p.description.trim(), category: p.category, condition: p.condition, available: p.available };

  let id = p.id;
  if (id) {
    const { error } = await supabase.from('products').update(row).eq('id', id).eq('shop_id', shop.id);
    if (error) return { error: commerceError(error.message) };
    const { data: old } = await supabase.from('product_media').select('path').eq('product_id', id);
    const keep = new Set(p.photos);
    const gone = (old ?? []).map((m) => m.path).filter((x) => !keep.has(x));
    if (gone.length) {
      await supabase.from('product_media').delete().eq('product_id', id).in('path', gone);
      await supabase.storage.from('product-media').remove(gone);
    }
    await supabase.from('product_media').delete().eq('product_id', id).in('path', p.photos);
  } else {
    if (!(await hitLimit('produto', user.id, 20, 86400))) return { error: 'Muitos anúncios hoje. Tente amanhã.' };
    const { data, error } = await supabase.from('products').insert({ ...row, shop_id: shop.id }).select('id').single();
    if (error || !data) return { error: commerceError(error?.message) };
    id = data.id as string;
  }
  const { error: mErr } = await supabase.from('product_media').insert(p.photos.map((path, i) => ({ product_id: id, path, sort: i })));
  if (mErr) return { error: commerceError(mErr.message) };
  revalidatePath('/minha-loja');
  revalidatePath('/comercio');
  return { ok: true, id };
}

/** Disponível sim/não, tirar do ar e voltar a anunciar (o que a equipe removeu não volta). */
export async function setProductState(form: FormData) {
  const id = z.string().uuid().parse(form.get('produto'));
  const action = String(form.get('acao'));
  const supabase = await createClient();
  const patch = action === 'disponivel' ? { available: true } : action === 'esgotado' ? { available: false }
    : action === 'tirar' ? { status: 'removido' } : action === 'voltar' ? { status: 'publicado' } : null;
  if (!patch) redirect('/minha-loja');
  const { error } = await supabase.from('products').update(patch).eq('id', id);
  revalidatePath('/minha-loja');
  redirect(`/minha-loja?${error ? `erro=${encodeURIComponent(commerceError(error.message))}` : `ok=${action}`}`);
}

/** O lojista aceita ou recusa quem mostrou interesse. Ao aceitar, os dois veem o WhatsApp um do outro. */
export async function answerInterest(form: FormData) {
  const product = z.string().uuid().parse(form.get('produto'));
  const buyer = z.string().uuid().parse(form.get('comprador'));
  const accept = form.get('resposta') === 'aceitar';
  const supabase = await createClient();
  const { error } = await supabase.rpc('answer_interest', { p_product: product, p_buyer: buyer, p_accept: accept });
  redirect(`/minha-loja/produto/${product}?${error ? `erro=${encodeURIComponent(commerceError(error.message))}` : `ok=${accept ? 'aceito' : 'recusado'}`}#interessados`);
}

/** Vira publicação "Novidade na loja" na Comunidade, ligada ao produto. */
export async function shareProduct(form: FormData) {
  const id = z.string().uuid().parse(form.get('produto'));
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/entrar');
  const { data: p } = await supabase.from('products').select('id, title, price_cents, shops!inner(name, owner_id, neighborhood_id)').eq('id', id).maybeSingle();
  const prod = p as unknown as { id: string; title: string; price_cents: number | null; shops: { name: string; owner_id: string; neighborhood_id: number | null } } | null;
  if (!prod || prod.shops.owner_id !== user.id) redirect('/minha-loja');
  const { data: dup } = await supabase.from('posts').select('id').eq('author_id', user.id).eq('product_id', id).eq('status', 'publicado').maybeSingle();
  if (dup) redirect(`/comunidade/${dup.id}`);
  const price = prod.price_cents === null ? 'preço a combinar' : `R$ ${(prod.price_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: prod.price_cents % 100 ? 2 : 0 })}`;
  const { data: post, error } = await supabase.from('posts').insert({
    author_id: user.id, kind: 'dia_a_dia', product_id: id, client_token: crypto.randomUUID(), neighborhood_id: prod.shops.neighborhood_id,
    body: `Novidade na loja ${prod.shops.name}: ${prod.title}, ${price}. Veja no Comércio do Ágape.`,
  }).select('id').single();
  if (error || !post) redirect(`/minha-loja/produto/${id}?erro=${encodeURIComponent('Não deu para publicar na comunidade agora. Tente de novo.')}`);
  revalidatePath('/comunidade');
  revalidatePath('/');
  redirect(`/comunidade/${post.id}?nova=1`);
}
