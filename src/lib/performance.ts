import 'server-only';
import { createClient } from '@/lib/supabase/server';

/** Um número do desempenho: no período e no período anterior. */
export interface Metric { now: number; prev: number }
export const METRIC_KEYS = ['visitas_perfil', 'visitas_loja', 'reacoes', 'comentarios', 'compartilhamentos', 'salvos', 'seguidores', 'conexoes', 'whatsapp'] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];
export interface Performance {
  days: 7 | 30; hasShop: boolean;
  metrics: Record<MetricKey, Metric>;
  top: { id: string; body: string; kind: string; n: number }[];
}

/** "Seu desempenho" (V5, Fase 5): só os números de quem está vendo, nunca quem visitou. */
export async function getMyPerformance(days: 7 | 30): Promise<Performance | null> {
  const { data } = await (await createClient()).rpc('my_performance', { p_days: days });
  if (!data) return null;
  const raw = data as { days: number; has_shop: boolean; metrics: Record<string, { now: number; prev: number }>; top: Performance['top'] };
  const metrics = Object.fromEntries(METRIC_KEYS.map((k) => [k, { now: Number(raw.metrics[k]?.now ?? 0), prev: Number(raw.metrics[k]?.prev ?? 0) }])) as Record<MetricKey, Metric>;
  return { days: raw.days === 30 ? 30 : 7, hasShop: raw.has_shop, metrics, top: (raw.top ?? []).map((t) => ({ ...t, n: Number(t.n) })) };
}

/** Conta uma visita ao perfil ou à loja (uma por pessoa por dia; nunca a própria). Falhar não atrapalha a página. */
export async function recordVisit(ownerId: string, kind: 'perfil' | 'loja') {
  try { await (await createClient()).rpc('record_visit', { p_owner: ownerId, p_kind: kind }); } catch { /* medição nunca bloqueia */ }
}

/** Marca que a pessoa usou o app hoje (para contar pessoas ativas, só no total). */
export async function recordActivity() {
  try { await (await createClient()).rpc('record_activity'); } catch { /* medição nunca bloqueia */ }
}

/** Números da rede para a equipe (só agregados). */
export interface Engagement {
  dau: number; wau: number; mau: number; retention: number | null;
  days: { day: string; active: number; posts: number; interactions: number }[];
  groups: { name: string; slug: string; posts: number }[];
  hoods: { name: string; posts: number }[];
}
export async function getAdminEngagement(): Promise<Engagement | null> {
  const { data, error } = await (await createClient()).rpc('admin_engagement');
  return error || !data ? null : data as Engagement;
}
