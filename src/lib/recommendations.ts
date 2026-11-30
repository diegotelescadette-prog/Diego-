import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';
import { normalize, type Recommendations } from '@/lib/recommendations-shared';

export async function getRecommendations(providerId: string): Promise<Recommendations | null> {
  const sb = await createClient();
  const { data } = await sb.rpc('provider_recommendations', { p_provider: providerId });
  return normalize(data);
}

export type NetworkPick = { id: string; slug: string; name: string; service: string | null; photo: string | null; network: number; names: string[] };

/** Início: profissionais indicados pelas conexões de quem vê. */
export async function getNetworkRecommended(limit = 6): Promise<NetworkPick[]> {
  const sb = await createClient();
  const { data } = await sb.rpc('network_recommended', { p_limit: limit });
  return ((data ?? []) as { provider_id: string; slug: string; name: string; service: string | null; photo_path: string | null; network: number; names: string[] | null }[])
    .map((r) => ({ id: r.provider_id, slug: r.slug, name: r.name, service: r.service, photo: photoUrl(r.photo_path), network: Number(r.network), names: r.names ?? [] }));
}
