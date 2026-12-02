import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';
import { getPosts } from '@/lib/posts';
import type { PostView } from '@/lib/posts-shared';
import { toPublicProfile, type ProfileRecommendation, type PublicProfile, type RecRelation, type SkillEndorsement } from '@/lib/public-profile-shared';

/** Perfil profissional como quem vê pode ver (null sem conta, com bloqueio ou se a conta não existe). */
export async function getPublicProfile(userId: string): Promise<PublicProfile | null> {
  if (!/^[0-9a-f-]{36}$/.test(userId)) return null;
  const { data } = await (await createClient()).rpc('public_profile', { p_user: userId });
  return toPublicProfile(data as Record<string, unknown> | null, photoUrl);
}

/** Foto pública de uma pessoa (perfil profissional publicado ou foto da conta). */
export async function getPublicPhoto(userId: string): Promise<string | null> {
  const { data } = await (await createClient()).rpc('public_photo', { p_user: userId });
  return photoUrl((data as string | null) ?? null);
}

/** Habilidades mostradas no perfil, com as confirmações (de quem vê, contagem e até 3 conexões). */
export async function getSkillEndorsements(userId: string): Promise<SkillEndorsement[]> {
  const { data } = await (await createClient()).rpc('skill_endorsement_counts', { p_user: userId });
  return ((data ?? []) as { skill: string; total: number; mine: boolean; names: string[] }[])
    .map((r) => ({ skill: r.skill, total: Number(r.total), mine: !!r.mine, names: r.names ?? [] }));
}

/** Recomendações escritas que quem vê pode ver (a dona vê também as ocultas). */
export async function getProfileRecommendations(userId: string): Promise<ProfileRecommendation[]> {
  const { data } = await (await createClient()).rpc('profile_recommendations', { p_user: userId });
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string, authorId: r.author_id as string, authorName: r.author_name as string, authorPhoto: photoUrl((r.author_photo as string) ?? null),
    relation: r.relation as RecRelation, body: r.body as string, status: r.status as ProfileRecommendation['status'],
    createdAt: r.created_at as string, network: !!r.network, mine: !!r.mine,
  }));
}

/** Como quem vê pode recomendar esta pessoa (vazio = não pode). */
export async function getRecommendationRelations(userId: string): Promise<RecRelation[]> {
  const { data } = await (await createClient()).rpc('recommendation_relations', { p_user: userId });
  return ((data ?? []) as RecRelation[]);
}

export interface PortfolioItem { post: PostView; doneOn: string | null; pinned: boolean }
/**
 * Portfólio: os trabalhos escolhidos (na ordem em que a pessoa escolheu); sem escolha, todos os trabalhos.
 * Só aparece o que quem vê pode ver (mesmas regras do feed). A dona recebe também os outros trabalhos, para escolher.
 */
export async function getPortfolio(userId: string, owner: boolean): Promise<{ items: PortfolioItem[]; auto: boolean }> {
  const sb = await createClient();
  const [works, { data: pins }] = await Promise.all([getPosts({ author: userId, kind: 'trabalho', limit: 60 }), sb.rpc('portfolio_of', { p_user: userId })]);
  if (!works.length) return { items: [], auto: true };
  const { data: dates } = await sb.from('posts').select('id, done_on').in('id', works.map((w) => w.id));
  const done = new Map((dates ?? []).map((d) => [d.id as string, (d.done_on as string | null) ?? null]));
  const order = ((pins ?? []) as { post_id: string }[]).map((p) => p.post_id);
  const pinned = new Set(order);
  const byId = new Map(works.map((w) => [w.id, w]));
  const item = (w: PostView): PortfolioItem => ({ post: w, doneOn: done.get(w.id) ?? null, pinned: pinned.has(w.id) });
  const chosen = order.map((id) => byId.get(id)).filter((w): w is PostView => !!w).map(item);
  if (!chosen.length) return { items: works.map(item), auto: true };
  return { items: owner ? [...chosen, ...works.filter((w) => !pinned.has(w.id)).map(item)] : chosen, auto: false };
}

/** @ do Instagram do perfil (só para quem tem conta e não está bloqueado). */
export async function getInstagram(userId: string): Promise<string | null> {
  const { data } = await (await createClient()).rpc('instagram_of', { p_user: userId });
  return typeof data === 'string' && data ? data : null;
}
