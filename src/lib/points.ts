import { createClient } from '@/lib/supabase/server';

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
