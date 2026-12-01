import 'server-only';
import type { Badges } from '@/lib/verification';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { photoUrl } from '@/lib/data';
import { signProductPaths } from '@/lib/commerce';
import { getPoints } from '@/lib/points';
import { levelOf } from '@/lib/points-shared';
import { isReaction, type ClientReview, type PostProduct, type CommentView, type MediaLabel, type PostKind, type Audience, type PostView, type ReactionKind, type FeedMode, type PostPoll } from '@/lib/posts-shared';

/** Validade dos links das fotos e vídeos. O bucket é privado: só publicações visíveis recebem link. */
const SIGNED_SECONDS = 6 * 3600;

type Row = {
  id: string; kind: PostKind; body: string; created_at: string; edited_at: string | null;
  author_id: string; is_provider: boolean; slug: string | null; display_name: string | null; photo_path: string | null;
  service_name: string | null; service_slug: string | null; category_name: string | null; category_slug: string | null; neighborhood_name: string | null;
  area_label: string | null; price_label: string | null; found: boolean; available_today: boolean;
  media: { kind: 'foto' | 'video'; path: string; label: MediaLabel }[];
  reactions: number; comments: number; reacted: boolean; saved: boolean; last_comment: { name: string; body: string } | null;
  my_reaction: string | null; reaction_counts: Record<string, number> | null;
  proof: { done_at: string | null; rating: number | null } | null;
};

/** Links assinados para os arquivos de publicações que a consulta (com RLS) já liberou. */
export async function signPaths(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  try {
    const { data } = await createAdminClient().storage.from('post-media').createSignedUrls(paths, SIGNED_SECONDS);
    for (const d of data ?? []) if (d.path && d.signedUrl) out.set(d.path, d.signedUrl);
  } catch { /* sem chave de servidor: publicações aparecem sem mídia */ }
  return out;
}

/** Selos públicos (só checagens feitas) de vários perfis de uma vez. */
export async function getBadges(ids: string[]): Promise<Map<string, Badges>> {
  const out = new Map<string, Badges>();
  if (!ids.length) return out;
  const supabase = await createClient();
  const { data } = await supabase.rpc('provider_badges', { p_ids: ids });
  for (const b of (data ?? []) as { provider_id: string; identity_checked: boolean; refs_confirmed: number; experience_years: number | null }[]) {
    out.set(b.provider_id, { identity: b.identity_checked, refs: Number(b.refs_confirmed), experience: b.experience_years });
  }
  return out;
}

export interface PostQuery {
  citySlug?: string; author?: string; post?: string; limit?: number;
  kind?: PostKind | null; category?: string | null; neighborhood?: number | null; saved?: boolean; following?: boolean;
  before?: string; beforeId?: string; community?: string;
}

/** Fotos públicas (perfil profissional publicado ou foto da conta) de várias contas. */
export async function getPhotos(ids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (!ids.length) return out;
  const { data } = await (await createClient()).rpc('public_photos', { p_ids: [...new Set(ids)] });
  for (const r of (data ?? []) as { user_id: string; photo_path: string | null }[]) out.set(r.user_id, photoUrl(r.photo_path));
  return out;
}

/** Linhas do banco viram publicações prontas para a tela (links assinados, selos, pontos, cliente e produto em lote). */
async function toViews(rows: (Row & { audience?: Audience | null })[], photos?: Map<string, string | null>, nested = false): Promise<PostView[]> {
  const supabase = await createClient();
  const urls = await signPaths(rows.flatMap((r) => (r.media ?? []).map((m) => m.path)));
  const ids = rows.map((r) => r.id);
  // Público, comunidade e compartilhamento de cada publicação (a RLS já deixou só as que quem vê pode ver).
  const meta = new Map<string, { audience: Audience; community: string | null; shared: string | null; shop: string | null }>();
  if (ids.length) {
    const { data: au } = await supabase.from('posts').select('id, audience, community_id, shared_post_id, shop_id').in('id', ids);
    for (const a of (au ?? []) as { id: string; audience: Audience; community_id: string | null; shared_post_id: string | null; shop_id: string | null }[]) {
      meta.set(a.id, { audience: a.audience, community: a.community_id, shared: a.shared_post_id, shop: a.shop_id });
    }
  }
  const proIds = [...new Set(rows.filter((r) => r.is_provider).map((r) => r.author_id))];
  const sharedIds = nested ? [] : [...new Set(rows.flatMap((r) => (meta.get(r.id)?.shared ? [meta.get(r.id)!.shared!] : [])))];
  const shopIds = [...new Set([...meta.values()].flatMap((m) => (m.shop ? [m.shop] : [])))];
  const pollIds = ids.filter((id) => meta.get(id)?.community);
  const [badges, reviews, products, points, pics, shares, originals, shops, polls] = await Promise.all([
    getBadges(proIds),
    getClientReviews(rows.filter((r) => r.kind === 'trabalho').map((r) => r.id)),
    getPostProducts(ids),
    getPoints(proIds),
    photos ? Promise.resolve(photos) : getPhotos(rows.map((r) => r.author_id)),
    getShareCounts(ids),
    getOriginals(sharedIds),
    getPostShops(shopIds),
    getPolls(pollIds),
  ]);
  return rows.map((r) => ({
    id: r.id, audience: r.audience ?? meta.get(r.id)?.audience ?? 'publico', kind: r.kind, body: r.body, createdAt: r.created_at, editedAt: r.edited_at,
    author: {
      id: r.author_id, isProvider: r.is_provider, slug: r.slug, name: r.display_name ?? 'Membro da comunidade',
      avatar: pics.get(r.author_id) ?? (r.is_provider ? photoUrl(r.photo_path) : null), area: r.area_label, availableToday: r.available_today,
      badges: r.is_provider ? badges.get(r.author_id) ?? null : null,
      level: r.is_provider && points.has(r.author_id) ? levelOf(points.get(r.author_id)!).name : null,
    },
    service: r.service_name, serviceSlug: r.service_slug, category: r.category_name, categorySlug: r.category_slug,
    neighborhood: r.neighborhood_name, price: r.price_label, found: r.found,
    media: (r.media ?? []).filter((m) => urls.has(m.path)).map((m) => ({ kind: m.kind, path: m.path, label: m.label ?? null, url: urls.get(m.path)! })),
    reactions: Number(r.reactions), comments: Number(r.comments), reacted: r.reacted, saved: r.saved, lastComment: r.last_comment,
    myReaction: isReaction(r.my_reaction) ? r.my_reaction : null,
    reactionCounts: Object.fromEntries(Object.entries(r.reaction_counts ?? {}).filter(([k]) => isReaction(k)).map(([k, n]) => [k, Number(n)])) as Partial<Record<ReactionKind, number>>,
    proof: r.proof ? { doneAt: r.proof.done_at, rating: r.proof.rating === null ? null : Number(r.proof.rating) } : null,
    clientReview: reviews.get(r.id) ?? null,
    product: products.get(r.id) ?? null,
    shares: shares.get(r.id) ?? 0,
    shareable: (r.audience ?? meta.get(r.id)?.audience ?? 'publico') === 'publico' && !meta.get(r.id)?.community,
    sharedOf: meta.get(r.id)?.shared ?? null,
    shared: meta.get(r.id)?.shared ? originals.get(meta.get(r.id)!.shared!) ?? null : null,
    shop: meta.get(r.id)?.shop ? shops.get(meta.get(r.id)!.shop!) ?? null : null,
    poll: polls.get(r.id) ?? null,
  }));
}

/** Enquetes das publicações de grupo, como quem vê pode ver. */
async function getPolls(ids: string[]): Promise<Map<string, PostPoll>> {
  const out = new Map<string, PostPoll>();
  if (!ids.length) return out;
  const { data } = await (await createClient()).rpc('poll_view', { p_posts: ids });
  for (const r of (data ?? []) as { post_id: string; question: string; closes_at: string; closed: boolean; my_vote: number | null; total: number; can_vote: boolean;
    options: { id: number; label: string; votes: number | null }[] }[]) {
    out.set(r.post_id, {
      question: r.question, closesAt: r.closes_at, closed: r.closed, myVote: r.my_vote === null ? null : Number(r.my_vote), total: Number(r.total), canVote: r.can_vote,
      options: (r.options ?? []).map((o) => ({ id: Number(o.id), label: o.label, votes: o.votes === null ? null : Number(o.votes) })),
    });
  }
  return out;
}

/** Lojas das novidades (nome, endereço e logo), lidas com os direitos de quem vê. */
async function getPostShops(ids: string[]): Promise<Map<string, NonNullable<PostView['shop']>>> {
  const out = new Map<string, NonNullable<PostView['shop']>>();
  if (!ids.length) return out;
  const { data } = await (await createClient()).from('shops').select('id, name, slug, logo_path').in('id', ids);
  const rows = (data ?? []) as { id: string; name: string; slug: string; logo_path: string | null }[];
  const urls = await signProductPaths(rows.flatMap((r) => (r.logo_path ? [r.logo_path] : [])));
  for (const r of rows) out.set(r.id, { id: r.id, name: r.name, slug: r.slug, logo: r.logo_path ? urls.get(r.logo_path) ?? null : null });
  return out;
}

/** Quantas vezes cada publicação foi compartilhada no Próximo. */
async function getShareCounts(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const { data } = await (await createClient()).rpc('share_counts', { p_posts: ids });
  for (const r of (data ?? []) as { post_id: string; shares: number }[]) out.set(r.post_id, Number(r.shares));
  return out;
}

/**
 * Originais dos compartilhamentos, lidos de novo com os direitos de quem vê: se o original foi apagado,
 * ficou só para conexões ou o autor está bloqueado (nos dois sentidos), ele não vem e a tela mostra "não está mais disponível".
 */
async function getOriginals(ids: string[]): Promise<Map<string, PostView>> {
  const out = new Map<string, PostView>();
  if (!ids.length) return out;
  const supabase = await createClient();
  const [lists, { data: peers }] = await Promise.all([
    Promise.all(ids.slice(0, 50).map(async (id) => {
      const { data } = await supabase.rpc('feed_posts', { p_post: id, p_limit: 1 });
      return (data ?? []) as Row[];
    })),
    supabase.rpc('my_block_peers'),
  ]);
  const hidden = new Set((peers ?? []) as string[]);
  const rows = lists.flat().filter((r) => !hidden.has(r.author_id));
  for (const v of await toViews(rows, undefined, true)) if (v.audience === 'publico') out.set(v.id, v);
  return out;
}

/** Publicações visíveis para quem está vendo (RLS + regras do feed). Usada no perfil, na página do post, nos salvos e nas comunidades. */
export async function getPosts(q: PostQuery = {}): Promise<PostView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('feed_posts', {
    p_city_slug: q.citySlug ?? null, p_author: q.author ?? null, p_post: q.post ?? null,
    p_before: q.before ?? null, p_before_id: q.beforeId ?? null, p_limit: q.limit ?? 20,
    p_kind: q.kind ?? null, p_category: q.category ?? null, p_neighborhood: q.neighborhood ?? null, p_saved: q.saved ?? false,
    p_following: q.following ?? false, p_community: q.community ?? null,
  });
  if (error) return [];
  return toViews((data ?? []) as Row[]);
}

export interface FeedQuery {
  mode: FeedMode; citySlug: string; kind?: PostKind | null; category?: string | null; neighborhood?: number | null;
  before?: string; beforeId?: string; offset?: number; limit?: number;
  /** 'video' = só publicações com vídeo (área Vídeos). */
  media?: 'video' | null;
}

/**
 * Feed da Início (V5): Para você, Seguindo ou Recentes. Já vem com a foto de todos os autores e sem quem está bloqueado.
 * Para você pagina por posição (`offset`); Seguindo e Recentes, pela data da última publicação (`before`).
 */
export async function getFeed(q: FeedQuery): Promise<PostView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('feed_v5', {
    p_mode: q.mode, p_city_slug: q.citySlug, p_before: q.before ?? null, p_before_id: q.beforeId ?? null,
    p_offset: q.offset ?? 0, p_limit: q.limit ?? 12, p_kind: q.kind ?? null, p_category: q.category ?? null, p_neighborhood: q.neighborhood ?? null,
    ...(q.media ? { p_media: q.media } : {}),
  });
  if (error) return [];
  const rows = (data ?? []) as (Row & { audience: Audience })[];
  const views = await toViews(rows, new Map(rows.map((r) => [r.author_id, photoUrl(r.photo_path)])));
  if (q.mode !== 'para_voce' || !views.length) return views;
  const { data: why } = await supabase.rpc('feed_reasons', { p_posts: views.map((v) => v.id) });
  const reasons = new Map(((why ?? []) as { post_id: string; reason: string | null }[]).map((r) => [r.post_id, r.reason]));
  return views.map((v) => ({ ...v, reason: reasons.get(v.id) ?? null }));
}

/** Produtos da loja ligados às publicações ("Novidade na loja"), só os que seguem à venda. */
async function getPostProducts(ids: string[]): Promise<Map<string, PostProduct>> {
  const out = new Map<string, PostProduct>();
  if (!ids.length) return out;
  const supabase = await createClient();
  const { data } = await supabase.rpc('post_products', { p_posts: ids });
  const rows = (data ?? []) as { post_id: string; product_id: string; title: string; price_cents: number | null; available: boolean; shop_name: string; shop_slug: string; cover: string | null }[];
  if (!rows.length) return out;
  const urls = await signProductPaths(rows.flatMap((r) => (r.cover ? [r.cover] : [])));
  for (const r of rows) {
    out.set(r.post_id, { id: r.product_id, title: r.title, priceCents: r.price_cents, available: r.available, shop: r.shop_name, shopSlug: r.shop_slug, cover: r.cover ? urls.get(r.cover) ?? null : null });
  }
  return out;
}

/** Clientes marcados nas publicações de trabalho (confirmados, e os pendentes do próprio prestador). */
async function getClientReviews(ids: string[]): Promise<Map<string, ClientReview>> {
  const out = new Map<string, ClientReview>();
  if (!ids.length) return out;
  const supabase = await createClient();
  const { data } = await supabase.rpc('post_client_reviews', { p_posts: ids });
  for (const r of (data ?? []) as { post_id: string; status: ClientReview['status']; client_name: string; rating: number | null; comment: string | null }[]) {
    out.set(r.post_id, { status: r.status, name: r.client_name, rating: r.rating, comment: r.comment });
  }
  return out;
}

/** Dados crus da publicação para o formulário de edição (só o autor). */
export async function getOwnPost(id: string, userId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from('posts')
    .select('id, kind, body, service_id, category_id, neighborhood_id, price_label, status, author_id, audience, community_id, done_on')
    .eq('id', id).eq('author_id', userId).maybeSingle();
  return data;
}

/** Comentários: visíveis para todos; ocultos aparecem só para o autor do comentário e o da publicação. */
export async function getComments(postId: string): Promise<CommentView[]> {
  const supabase = await createClient();
  const { data } = await supabase.from('post_comments')
    .select('id, parent_id, author_id, author_name, body, created_at, edited_at, status, provider_id')
    .eq('post_id', postId).neq('status', 'removido').order('created_at').limit(500);
  // Comentários de quem você bloqueou (ou que bloqueou você) não aparecem.
  const [{ data: peers }, { data: likeRows }] = await Promise.all([supabase.rpc('my_block_peers'), supabase.rpc('comment_likes', { p_post: postId })]);
  const hidden = new Set(((peers ?? []) as string[]));
  const likes = new Map(((likeRows ?? []) as { comment_id: number; likes: number; mine: boolean }[]).map((l) => [Number(l.comment_id), l]));
  const rows = (data ?? []).filter((c) => !c.author_id || !hidden.has(c.author_id));
  const ids = [...new Set(rows.map((c) => c.provider_id).filter(Boolean))] as string[];
  const providers = new Map<string, { slug: string; name: string; service: string | null }>();
  if (ids.length) {
    const { data: profs } = await supabase.from('provider_profiles').select('id, slug, display_name, services:main_service_id(name)').in('id', ids).eq('status', 'published');
    for (const p of (profs ?? []) as unknown as { id: string; slug: string; display_name: string; services: { name: string } | null }[]) {
      providers.set(p.id, { slug: p.slug, name: p.display_name, service: p.services?.name ?? null });
    }
  }
  return rows.map((c) => ({
    id: c.id, parentId: c.parent_id, authorId: c.author_id, name: c.author_name, body: c.body, createdAt: c.created_at, editedAt: c.edited_at,
    status: c.status as CommentView['status'], provider: c.provider_id ? providers.get(c.provider_id) ?? null : null,
    likes: Number(likes.get(c.id)?.likes ?? 0), liked: !!likes.get(c.id)?.mine,
  }));
}

/** Quem está vendo: perfil profissional (e se pode publicar trabalhos) e nome público. */
export async function getPoster(userId: string) {
  const supabase = await createClient();
  const [{ data: prof }, { data: nm }, { data: canPro }] = await Promise.all([
    supabase.from('provider_profiles').select('display_name, status, main_service_id').eq('id', userId).maybeSingle(),
    supabase.from('member_names').select('name').eq('user_id', userId).maybeSingle(),
    supabase.rpc('provider_in_community', { p_provider: userId }),
  ]);
  const providerName = prof?.status === 'published' && prof.display_name ? prof.display_name : null;
  let services: { id: number; name: string }[] = [];
  if (canPro) {
    const { data } = await supabase.from('provider_services').select('services(id, name)').eq('provider_id', userId);
    services = ((data ?? []) as unknown as { services: { id: number; name: string } | null }[]).flatMap((r) => (r.services ? [r.services] : []));
  }
  return {
    hasProfile: !!prof, profileStatus: prof?.status ?? null, canPostAsProvider: !!canPro, services,
    mainServiceId: prof?.main_service_id ?? null, publicName: providerName ?? nm?.name ?? null, memberName: nm?.name ?? null, providerName,
  };
}
