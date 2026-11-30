import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';

/** Total de pontos de vários prestadores (perfis visíveis). */
export async function getPoints(ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { data } = await (await createClient()).rpc('provider_points', { p_ids: ids });
  return new Map(((data ?? []) as { provider_id: string; points: number }[]).map((r) => [r.provider_id, Number(r.points)]));
}

/** Detalhe dos próprios pontos, regra por regra. */
export async function getMyPoints() {
  const { data } = await (await createClient()).rpc('my_points');
  const rows = ((data ?? []) as { rule: string; qty: number; points: number }[]).map((r) => ({ ...r, qty: Number(r.qty), points: Number(r.points) }));
  return { rows, total: Math.max(0, rows.reduce((n, r) => n + r.points, 0)) };
}

export interface Highlight { id: string; slug: string; name: string; photo: string | null; service: string | null; week: number; total: number }

/** Destaques da semana: quem mais ganhou pontos nos últimos 7 dias. */
export async function getWeeklyHighlights(limit = 6): Promise<Highlight[]> {
  const { data } = await (await createClient()).rpc('weekly_highlights', { p_limit: limit });
  return ((data ?? []) as { id: string; slug: string; display_name: string | null; photo_path: string | null; main_service: string | null; week_points: number; total_points: number }[])
    .map((r) => ({ id: r.id, slug: r.slug, name: r.display_name ?? 'Profissional', photo: photoUrl(r.photo_path), service: r.main_service, week: Number(r.week_points), total: Number(r.total_points) }));
}
