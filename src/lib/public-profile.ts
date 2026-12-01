import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';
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
