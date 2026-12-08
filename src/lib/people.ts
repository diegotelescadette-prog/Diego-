import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';
import { signProductPaths } from '@/lib/commerce';

/** Pessoa achada pelo nome: só o que já é público no perfil (nome, foto, frase, bairro). */
export interface FoundPerson { id: string; name: string; photo: string | null; headline: string | null; neighborhood: string | null; providerSlug: string | null; state: string }
export interface FoundShop { id: string; slug: string; name: string; logo: string | null; neighborhood: string | null }
export interface Follower { id: string; name: string; photo: string | null; neighborhood: string | null; since: string; via: 'perfil' | 'loja' | 'ambos'; state: string }
export interface Followed { kind: 'profissional' | 'loja'; id: string; href: string; name: string; photo: string | null; since: string }

async function signLogos<T extends { logo_path?: string | null; photo?: string | null }>(rows: T[], key: 'logo_path' | 'photo') {
  return signProductPaths(rows.map((r) => r[key]).filter((x): x is string => !!x));
}

export async function searchPeople(q: string, limit = 20): Promise<FoundPerson[]> {
  if (q.trim().length < 2) return [];
  const { data } = await (await createClient()).rpc('search_people', { p_q: q, p_limit: limit });
  return ((data ?? []) as { user_id: string; name: string; photo: string | null; headline: string | null; neighborhood: string | null; provider_slug: string | null; state: string }[])
    .map((r) => ({ id: r.user_id, name: r.name, photo: photoUrl(r.photo), headline: r.headline, neighborhood: r.neighborhood, providerSlug: r.provider_slug, state: r.state }));
}

export async function searchShops(q: string, limit = 10): Promise<FoundShop[]> {
  if (q.trim().length < 2) return [];
  const { data } = await (await createClient()).rpc('search_shops', { p_q: q, p_limit: limit });
  const rows = (data ?? []) as { id: string; slug: string; name: string; logo_path: string | null; neighborhood: string | null }[];
  const urls = await signLogos(rows, 'logo_path');
  return rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, logo: r.logo_path ? urls.get(r.logo_path) ?? null : null, neighborhood: r.neighborhood }));
}

/** Quem segue o seu perfil profissional ou a sua loja (só você vê). */
export async function getMyFollowers(): Promise<Follower[]> {
  const { data } = await (await createClient()).rpc('my_followers');
  return ((data ?? []) as { user_id: string; name: string; photo: string | null; neighborhood: string | null; since: string; via: Follower['via']; state: string }[])
    .map((r) => ({ id: r.user_id, name: r.name, photo: photoUrl(r.photo), neighborhood: r.neighborhood, since: r.since, via: r.via, state: r.state }));
}

/** Profissionais e lojas que você segue. */
export async function getMyFollowing(): Promise<Followed[]> {
  const { data } = await (await createClient()).rpc('my_following');
  const rows = (data ?? []) as { kind: Followed['kind']; id: string; slug: string; name: string; photo: string | null; since: string }[];
  const urls = await signLogos(rows.filter((r) => r.kind === 'loja'), 'photo');
  return rows.map((r) => ({
    kind: r.kind, id: r.id, name: r.name, since: r.since,
    href: r.kind === 'loja' ? `/comercio/loja/${r.slug}` : `/p/${r.slug}`,
    photo: r.kind === 'loja' ? (r.photo ? urls.get(r.photo) ?? null : null) : photoUrl(r.photo),
  }));
}
