import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';
import { signPaths } from '@/lib/posts';
import { isReaction, type ReactionKind } from '@/lib/posts-shared';
import type { OverlayStyle, StoryAudience } from '@/lib/stories-shared';

/** Um momento no ar (foto ou vídeo que some em 24 horas). */
export interface StoryItem {
  id: string; kind: 'foto' | 'video'; url: string; caption: string; createdAt: string; seen: boolean;
  audience: StoryAudience; overlayText: string; overlayStyle: OverlayStyle; myReaction: ReactionKind | null;
}
/** Autor com momentos no ar, na ordem da faixa: os seus, os não vistos, os mais novos. */
export interface StoryGroup {
  authorId: string; name: string; slug: string | null; avatar: string | null;
  mine: boolean; allSeen: boolean; latest: string; items: StoryItem[];
}

type Row = {
  author_id: string; name: string | null; slug: string | null; photo_path: string | null; is_mine: boolean; all_seen: boolean; latest: string;
  items: { id: string; kind: 'foto' | 'video'; path: string; caption: string; created_at: string; seen: boolean;
           audience?: StoryAudience; overlay_text?: string; overlay_style?: OverlayStyle; my_reaction?: string | null }[];
};

/** Momentos visíveis agora (RLS: no ar e não removidos). Os arquivos recebem links assinados pelo servidor. */
export async function getStories(): Promise<StoryGroup[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('stories_feed');
  if (error) return [];
  const rows = (data ?? []) as Row[];
  const urls = await signPaths(rows.flatMap((r) => r.items.map((i) => i.path)));
  return rows
    .map((r) => ({
      authorId: r.author_id, name: r.name ?? 'Membro da comunidade', slug: r.slug, avatar: photoUrl(r.photo_path),
      mine: r.is_mine, allSeen: r.all_seen, latest: r.latest,
      items: r.items.filter((i) => urls.has(i.path)).map((i) => ({
        id: i.id, kind: i.kind, url: urls.get(i.path)!, caption: i.caption, createdAt: i.created_at, seen: i.seen,
        audience: i.audience ?? 'publico', overlayText: i.overlay_text ?? '', overlayStyle: i.overlay_style ?? 'claro',
        myReaction: isReaction(i.my_reaction) ? i.my_reaction : null,
      })),
    }))
    .filter((g) => g.items.length > 0);
}

/** Quantas pessoas viram cada momento do autor (só o próprio autor consegue ler). */
export async function getViewCounts(storyIds: string[]): Promise<Record<string, number>> {
  if (!storyIds.length) return {};
  const supabase = await createClient();
  const { data } = await supabase.from('story_views').select('story_id').in('story_id', storyIds);
  const out: Record<string, number> = {};
  for (const v of data ?? []) out[v.story_id] = (out[v.story_id] ?? 0) + 1;
  return out;
}

/** Um Destaque (coleção permanente de Momentos) como quem vê pode ver. */
export interface Highlight { id: string; title: string; cover: string | null; items: StoryItem[] }

type HighlightRow = {
  id: string; title: string; cover_path: string | null;
  items: { id: string; kind: 'foto' | 'video'; path: string; caption: string; overlay_text: string; overlay_style: OverlayStyle; created_at: string }[];
};

/** Destaques de uma pessoa (só os momentos que quem vê pode ver; Destaque vazio para quem vê não aparece). */
export async function getHighlights(userId: string): Promise<Highlight[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('profile_highlights', { p_user: userId });
  if (error) return [];
  const rows = (data ?? []) as HighlightRow[];
  const urls = await signPaths([...new Set(rows.flatMap((r) => [...r.items.map((i) => i.path), ...(r.cover_path ? [r.cover_path] : [])]))]);
  return rows.map((r) => ({
    id: r.id, title: r.title, cover: r.cover_path ? urls.get(r.cover_path) ?? null : null,
    items: r.items.filter((i) => urls.has(i.path)).map((i) => ({
      id: i.id, kind: i.kind, url: urls.get(i.path)!, caption: i.caption, createdAt: i.created_at, seen: true,
      audience: 'publico' as const, overlayText: i.overlay_text ?? '', overlayStyle: i.overlay_style ?? 'claro', myReaction: null,
    })),
  })).filter((h) => h.items.length > 0);
}

/** Os Destaques da própria conta (para guardar um momento). */
export async function getMyHighlights(): Promise<{ id: string; title: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.from('story_highlights').select('id, title').order('sort').order('created_at');
  return (data ?? []) as { id: string; title: string }[];
}
