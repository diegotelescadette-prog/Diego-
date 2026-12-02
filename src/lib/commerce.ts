import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { CommerceCategory } from './commerce-shared';
import { photoUrl } from '@/lib/data';

const SIGNED_SECONDS = 60 * 60;

export interface ShopView {
  id: string; ownerId: string; slug: string; name: string; category: CommerceCategory; neighborhoodId: number | null; neighborhood: string | null;
  delivery: boolean; pickup: boolean; hours: string | null; about: string | null; logo: string | null; logoPath: string | null;
  status: 'ativa' | 'pausada'; removedNote: string | null; verified: boolean;
  cover: string | null; coverPath: string | null; aboutLong: string | null; address: string | null; whatsappOpen: boolean; instagram: string | null;
}
export interface ProductCard {
  id: string; title: string; priceCents: number | null; category: CommerceCategory; condition: 'novo' | 'usado'; available: boolean;
  createdAt: string; shopName: string; shopSlug: string; neighborhood: string | null; delivery: boolean; pickup: boolean; verified: boolean; cover: string | null;
}
export interface ProductView extends ProductCard {
  description: string; status: 'publicado' | 'removido'; removedNote: string | null; shopId: string; ownerId: string;
  photos: { path: string; url: string }[];
}

/** Links assinados das fotos de produtos (bucket privado). */
export async function signProductPaths(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  try {
    const { data } = await createAdminClient().storage.from('product-media').createSignedUrls(paths, SIGNED_SECONDS);
    for (const d of data ?? []) if (d.path && d.signedUrl) out.set(d.path, d.signedUrl);
  } catch { /* sem chave de servidor: produtos aparecem sem foto */ }
  return out;
}

type ShopRow = {
  id: string; owner_id: string; slug: string; name: string; category: CommerceCategory; neighborhood_id: number | null; delivery: boolean; pickup: boolean;
  hours: string | null; about: string | null; logo_path: string | null; status: 'ativa' | 'pausada'; removed_note: string | null; neighborhoods: { name: string } | null;
  cover_path: string | null; about_long: string | null; address_public: string | null; whatsapp_open: boolean; instagram: string | null;
};
async function toShop(r: ShopRow | null): Promise<ShopView | null> {
  if (!r) return null;
  const supabase = await createClient();
  const [{ data: verified }, urls] = await Promise.all([
    supabase.rpc('shop_verified', { p_owner: r.owner_id }),
    signProductPaths([r.logo_path, r.cover_path].filter((x): x is string => !!x)),
  ]);
  return {
    id: r.id, ownerId: r.owner_id, slug: r.slug, name: r.name, category: r.category, neighborhoodId: r.neighborhood_id, neighborhood: r.neighborhoods?.name ?? null,
    delivery: r.delivery, pickup: r.pickup, hours: r.hours, about: r.about, logoPath: r.logo_path, logo: r.logo_path ? urls.get(r.logo_path) ?? null : null,
    status: r.status, removedNote: r.removed_note, verified: !!verified,
    coverPath: r.cover_path, cover: r.cover_path ? urls.get(r.cover_path) ?? null : null,
    aboutLong: r.about_long, address: r.address_public, whatsappOpen: r.whatsapp_open, instagram: r.instagram,
  };
}
const SHOP_COLS = 'id, owner_id, slug, name, category, neighborhood_id, delivery, pickup, hours, about, logo_path, status, removed_note, cover_path, about_long, address_public, whatsapp_open, instagram, neighborhoods(name)';

export async function getMyShop(userId: string): Promise<ShopView | null> {
  const supabase = await createClient();
  const { data } = await supabase.from('shops').select(SHOP_COLS).eq('owner_id', userId).maybeSingle();
  return toShop(data as unknown as ShopRow | null);
}
export async function getShopBySlug(slug: string): Promise<ShopView | null> {
  const supabase = await createClient();
  const { data } = await supabase.from('shops').select(SHOP_COLS).eq('slug', slug).maybeSingle();
  return toShop(data as unknown as ShopRow | null);
}

export interface CommerceQuery { q?: string; category?: string; neighborhood?: number; delivery?: boolean; min?: number; max?: number; shop?: string; limit?: number; offset?: number }

/** Vitrine: produtos publicados de lojas ativas, com filtros. */
export async function searchProducts(f: CommerceQuery): Promise<{ items: ProductCard[]; total: number }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('commerce_search', {
    p_q: f.q || null, p_category: f.category || null, p_neighborhood: f.neighborhood ?? null, p_delivery: !!f.delivery,
    p_min: f.min ?? null, p_max: f.max ?? null, p_shop: f.shop ?? null, p_limit: f.limit ?? 24, p_offset: f.offset ?? 0,
  });
  if (error) return { items: [], total: 0 };
  const rows = (data ?? []) as {
    id: string; title: string; price_cents: number | null; category: CommerceCategory; condition: 'novo' | 'usado'; available: boolean; created_at: string;
    shop_name: string; shop_slug: string; neighborhood: string | null; delivery: boolean; pickup: boolean; verified: boolean; cover: string | null; total: number;
  }[];
  const urls = await signProductPaths(rows.map((r) => r.cover).filter(Boolean) as string[]);
  return {
    total: rows.length ? Number(rows[0].total) : 0,
    items: rows.map((r) => ({
      id: r.id, title: r.title, priceCents: r.price_cents, category: r.category, condition: r.condition, available: r.available, createdAt: r.created_at,
      shopName: r.shop_name, shopSlug: r.shop_slug, neighborhood: r.neighborhood, delivery: r.delivery, pickup: r.pickup, verified: r.verified,
      cover: r.cover ? urls.get(r.cover) ?? null : null,
    })),
  };
}

/** Produto com fotos e loja (null quando não é visível para quem pede). */
export async function getProduct(id: string): Promise<ProductView | null> {
  const supabase = await createClient();
  const { data: p } = await supabase.from('products')
    .select('id, title, price_cents, description, category, condition, available, status, removed_note, created_at, shop_id, product_media(path, sort, id), shops(owner_id, name, slug, delivery, pickup, neighborhoods(name))')
    .eq('id', id).maybeSingle();
  if (!p) return null;
  const r = p as unknown as {
    id: string; title: string; price_cents: number | null; description: string; category: CommerceCategory; condition: 'novo' | 'usado'; available: boolean;
    status: 'publicado' | 'removido'; removed_note: string | null; created_at: string; shop_id: string; product_media: { path: string; sort: number; id: number }[];
    shops: { owner_id: string; name: string; slug: string; delivery: boolean; pickup: boolean; neighborhoods: { name: string } | null };
  };
  const media = [...(r.product_media ?? [])].sort((a, b) => a.sort - b.sort || a.id - b.id);
  const [urls, { data: verified }] = await Promise.all([
    signProductPaths(media.map((m) => m.path)),
    supabase.rpc('shop_verified', { p_owner: r.shops.owner_id }),
  ]);
  const photos = media.filter((m) => urls.has(m.path)).map((m) => ({ path: m.path, url: urls.get(m.path)! }));
  return {
    id: r.id, title: r.title, priceCents: r.price_cents, category: r.category, condition: r.condition, available: r.available, createdAt: r.created_at,
    description: r.description, status: r.status, removedNote: r.removed_note, shopId: r.shop_id, ownerId: r.shops.owner_id,
    shopName: r.shops.name, shopSlug: r.shops.slug, neighborhood: r.shops.neighborhoods?.name ?? null, delivery: r.shops.delivery, pickup: r.shops.pickup,
    verified: !!verified, cover: photos[0]?.url ?? null, photos,
  };
}

/** Produtos da própria loja (inclui os fora do ar), para o painel Minha loja. */
export async function getMyProducts(shopId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from('products')
    .select('id, title, price_cents, available, status, removed_note, created_at, product_interests(status)')
    .eq('shop_id', shopId).order('created_at', { ascending: false });
  return ((data ?? []) as unknown as { id: string; title: string; price_cents: number | null; available: boolean; status: 'publicado' | 'removido'; removed_note: string | null; created_at: string; product_interests: { status: string }[] }[])
    .map((p) => ({ ...p, pending: p.product_interests.filter((i) => i.status === 'pendente').length, interests: p.product_interests.length }));
}

export interface ShopCard { followers: number; following: boolean; whatsapp: boolean; blocked: boolean }
/** Seguidores da loja, se quem vê segue, se há WhatsApp aberto e se há bloqueio entre os dois. */
export async function getShopCard(shopId: string): Promise<ShopCard> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('shop_card', { p_shop: shopId });
  const d = (data ?? {}) as Partial<ShopCard>;
  return { followers: Number(d.followers ?? 0), following: !!d.following, whatsapp: !!d.whatsapp, blocked: !!d.blocked };
}

export interface ShopReview {
  id: string; authorId: string; authorName: string; authorPhoto: string | null; rating: number; body: string | null;
  reply: string | null; repliedAt: string | null; status: 'visivel' | 'em_analise' | 'removida'; createdAt: string; mine: boolean;
}
/** Avaliações da loja como quem vê pode ver, com a média das visíveis. */
export async function getShopReviews(shopId: string): Promise<{ items: ShopReview[]; average: number | null; total: number }> {
  const supabase = await createClient();
  const [{ data: rows }, { data: rate }] = await Promise.all([
    supabase.rpc('shop_reviews_of', { p_shop: shopId }),
    supabase.rpc('shop_rating', { p_shop: shopId }),
  ]);
  const r0 = ((rate ?? []) as { average: number | null; total: number }[])[0];
  const items = ((rows ?? []) as { id: string; author_id: string; author_name: string; author_photo: string | null; rating: number; body: string | null;
    reply: string | null; replied_at: string | null; status: ShopReview['status']; created_at: string; mine: boolean }[]).map((x) => ({
    id: x.id, authorId: x.author_id, authorName: x.author_name, authorPhoto: photoUrl(x.author_photo ?? null), rating: Number(x.rating),
    body: x.body, reply: x.reply, repliedAt: x.replied_at, status: x.status, createdAt: x.created_at, mine: x.mine,
  }));
  return { items, average: r0?.average === null || r0?.average === undefined ? null : Number(r0.average), total: Number(r0?.total ?? 0) };
}
