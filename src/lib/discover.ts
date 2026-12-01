import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';
import { signProductPaths } from '@/lib/commerce';

/** Pessoa sugerida no Descobrir: só nome público, foto, frase profissional e bairro. */
export interface DiscoverPerson { id: string; name: string; photo: string | null; headline: string | null; openToWork: boolean; neighborhood: string | null; mutual: number; reason: string }
/** Empresa local no Descobrir. */
export interface DiscoverShop { id: string; slug: string; name: string; category: string; neighborhood: string | null; logo: string | null; followers: number; rating: number | null; reviews: number; verified: boolean }

/** Pessoas para conhecer: conexões em comum e mesmo bairro, sem quem já é conexão e sem bloqueio. */
export async function getDiscoverPeople(neighborhood: number | null, limit = 6): Promise<DiscoverPerson[]> {
  const { data } = await (await createClient()).rpc('discover_people', { p_neighborhood: neighborhood, p_limit: limit });
  return ((data ?? []) as { user_id: string; name: string; photo: string | null; headline: string | null; open_to_work: boolean; neighborhood: string | null; mutual: number; reason: string }[])
    .map((r) => ({ id: r.user_id, name: r.name, photo: photoUrl(r.photo), headline: r.headline, openToWork: !!r.open_to_work, neighborhood: r.neighborhood, mutual: Number(r.mutual), reason: r.reason }));
}

/** Empresas locais ativas, das mais seguidas para as menos, com filtro de bairro. */
export async function getDiscoverShops(neighborhood: number | null, limit = 6): Promise<DiscoverShop[]> {
  const { data } = await (await createClient()).rpc('discover_shops', { p_neighborhood: neighborhood, p_limit: limit });
  const rows = (data ?? []) as { id: string; slug: string; name: string; category: string; neighborhood: string | null; logo_path: string | null; followers: number; rating: number | null; reviews: number; verified: boolean }[];
  const urls = await signProductPaths(rows.flatMap((r) => (r.logo_path ? [r.logo_path] : [])));
  return rows.map((r) => ({
    id: r.id, slug: r.slug, name: r.name, category: r.category, neighborhood: r.neighborhood, logo: r.logo_path ? urls.get(r.logo_path) ?? null : null,
    followers: Number(r.followers), rating: r.rating == null ? null : Number(r.rating), reviews: Number(r.reviews), verified: !!r.verified,
  }));
}

/** Sugestão de conexão ("Pessoas que você talvez conheça"). */
export interface SuggestedPerson { id: string; name: string; photo: string | null; headline: string | null; neighborhood: string | null; reason: string }

/** Pessoas que você talvez conheça: conexões em comum, grupos, serviços fechados, comentários e bairro. */
export async function getSuggestions(limit = 6): Promise<SuggestedPerson[]> {
  const { data } = await (await createClient()).rpc('suggest_people', { p_limit: limit });
  return ((data ?? []) as { user_id: string; name: string; photo: string | null; headline: string | null; neighborhood: string | null; reason: string }[])
    .map((r) => ({ id: r.user_id, name: r.name, photo: photoUrl(r.photo), headline: r.headline, neighborhood: r.neighborhood, reason: r.reason }));
}

/** Algo que chegou no bairro de quem vê (V5, Fase 5): profissional, loja ou evento. */
export interface NewInHood { kind: 'profissional' | 'loja' | 'evento'; id: string; href: string; name: string; subtitle: string | null; photo: string | null }

/** "Novo no seu bairro": profissionais, lojas e eventos dos últimos 14 dias. Vazio para quem não informou o bairro. */
export async function getNewInHood(limit = 9): Promise<NewInHood[]> {
  const { data } = await (await createClient()).rpc('new_in_hood', { p_days: 14, p_limit: limit });
  return ((data ?? []) as { kind: NewInHood['kind']; id: string; slug: string | null; name: string; subtitle: string | null; photo_path: string | null }[])
    .map((r) => ({
      kind: r.kind, id: r.id, name: r.name, subtitle: r.subtitle, photo: photoUrl(r.photo_path),
      href: r.kind === 'profissional' ? `/p/${r.slug}` : r.kind === 'loja' ? `/comercio/loja/${r.slug}` : `/eventos/${r.id}`,
    }));
}

/** O bairro de quem vê (do cadastro), para a aba "Meu bairro". */
export async function getMyHood(userId: string): Promise<{ id: number; name: string } | null> {
  const { data } = await (await createClient()).from('member_accounts').select('neighborhood_id, neighborhoods(name)').eq('user_id', userId).maybeSingle();
  const row = data as unknown as { neighborhood_id: number | null; neighborhoods: { name: string } | null } | null;
  return row?.neighborhood_id ? { id: row.neighborhood_id, name: row.neighborhoods?.name ?? 'seu bairro' } : null;
}
