import type { Badges } from './verification';
// Tipos e regras das publicações da comunidade, usados no servidor e no navegador.
export type PostKind = 'dia_a_dia' | 'trabalho' | 'divulgacao' | 'pedido';
export type MediaLabel = 'antes' | 'depois' | null;
export type ReactionKind = 'valeu' | 'inspirou' | 'to_junto' | 'indico';
/** Reações da comunidade (uma por pessoa; tocar de novo na mesma tira). */
export const REACTIONS: { key: ReactionKind; label: string }[] = [
  { key: 'valeu', label: 'Valeu' },
  { key: 'inspirou', label: 'Inspirou' },
  { key: 'to_junto', label: 'Tô junto' },
  { key: 'indico', label: 'Indico' },
];
export const isReaction = (r: unknown): r is ReactionKind => REACTIONS.some((x) => x.key === r);
/** "12 reações · 8 Valeu" — o tipo mais usado aparece junto do total. */
export function reactionSummary(counts: Partial<Record<ReactionKind, number>>): string {
  const total = REACTIONS.reduce((n, r) => n + (counts[r.key] ?? 0), 0);
  if (!total) return '';
  const top = [...REACTIONS].sort((a, b) => (counts[b.key] ?? 0) - (counts[a.key] ?? 0))[0];
  const head = total === 1 ? '1 reação' : `${total} reações`;
  return (counts[top.key] ?? 0) === total ? `${head} · ${top.label}` : `${head} · mais: ${top.label}`;
}
/** Prova do "Feito pelo Próximo": quando o pedido foi concluído e a nota do cliente (se avaliou). */
export interface PostProof { doneAt: string | null; rating: number | null }
/** Cliente marcado no post: confirmado (todos veem nome, nota e comentário) ou pendente (só o prestador vê). */
export interface ClientReview { status: 'confirmado' | 'pendente'; name: string; rating: number | null; comment: string | null }

/** Produto da loja ligado à publicação ("Novidade na loja"). */
export interface PostProduct { id: string; title: string; priceCents: number | null; available: boolean; shop: string; shopSlug: string; cover: string | null }

export interface PostMedia { kind: 'foto' | 'video'; url: string; path: string; label: MediaLabel }
export type Audience = 'publico' | 'conexoes';
export const AUDIENCE_LABEL: Record<Audience, string> = { publico: 'Público', conexoes: 'Só conexões' };

export interface PostView {
  audience: Audience;
  id: string; kind: PostKind; body: string; createdAt: string; editedAt: string | null;
  author: { id: string; isProvider: boolean; slug: string | null; name: string; avatar: string | null; area: string | null; availableToday: boolean; badges?: Badges | null; level?: string | null };
  service: string | null; serviceSlug: string | null; category: string | null; categorySlug: string | null;
  neighborhood: string | null; price: string | null; found: boolean;
  media: PostMedia[]; reactions: number; comments: number; reacted: boolean; saved: boolean;
  myReaction: ReactionKind | null; reactionCounts: Partial<Record<ReactionKind, number>>; proof: PostProof | null;
  clientReview: ClientReview | null;
  product?: PostProduct | null;
  lastComment: { name: string; body: string } | null;
  /** Quantas vezes foi compartilhada no Próximo. */
  shares?: number;
  /** Pode ser compartilhada no Próximo (pública e fora de comunidade). */
  shareable?: boolean;
  /** Compartilhamento: id do original e o original como quem vê pode ver (null = não está mais disponível). */
  sharedOf?: string | null;
  shared?: PostView | null;
  /** Novidade publicada em nome de uma loja (V5, Fase 4). */
  shop?: { id: string; name: string; slug: string; logo: string | null } | null;
  /** Enquete de grupo (V5, Fase 4). `votes` vem nulo enquanto quem vê não votou (e a enquete está aberta). */
  poll?: PostPoll | null;
  /** "Por que estou vendo isto" (só no Para você, V5 Fase 5). */
  reason?: string | null;
}
export interface PostPoll {
  question: string; closesAt: string; closed: boolean; myVote: number | null; total: number; canVote: boolean;
  options: { id: number; label: string; votes: number | null }[];
}
export interface CommentView {
  id: number; parentId: number | null; authorId: string; name: string; body: string; createdAt: string; editedAt: string | null;
  status: 'visivel' | 'oculto' | 'removido';
  provider: { slug: string; name: string; service: string | null } | null;
  likes?: number; liked?: boolean;
}

export const POST_KINDS: { key: PostKind; label: string; plural: string; cta: string; hint: string }[] = [
  { key: 'dia_a_dia', label: 'Dia a dia', plural: 'Dia a dia', cta: 'Contar do meu dia', hint: 'Uma foto, um vídeo ou umas palavras sobre o seu dia' },
  { key: 'trabalho', label: 'Trabalho', plural: 'Trabalhos', cta: 'Mostrar um trabalho', hint: 'Fotos de um serviço que você fez, com antes e depois' },
  { key: 'divulgacao', label: 'Divulgação', plural: 'Divulgação', cta: 'Divulgar meu serviço', hint: 'Conte o que você faz, onde atende e o preço, se quiser' },
  { key: 'pedido', label: 'Pedido de indicação', plural: 'Pedidos de indicação', cta: 'Pedir uma indicação', hint: 'Peça à comunidade um bom profissional' },
];
export const KIND_LABEL: Record<PostKind, string> = { dia_a_dia: 'Dia a dia', trabalho: 'Trabalho', divulgacao: 'Divulgação', pedido: 'Pedido de indicação' };
export const isKind = (k: unknown): k is PostKind => k === 'dia_a_dia' || k === 'trabalho' || k === 'divulgacao' || k === 'pedido';
/** Tipos que qualquer conta com nome público pode usar. */
export const MEMBER_KINDS: PostKind[] = ['dia_a_dia', 'pedido'];
/** Tipos que só prestadores com perfil publicado e cobertura confirmada podem usar. */
export const PROVIDER_KINDS: PostKind[] = ['trabalho', 'divulgacao'];

export const POST_LIMITS = { body: 2000, photos: 6, photoMB: 8, videoMB: 50, videoSeconds: 60, comment: 1000, price: 60 } as const;
export const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
export const POST_REPORT_REASON: Record<string, string> = {
  golpe_ou_cobranca: 'Golpe ou cobrança', conteudo_improprio: 'Conteúdo impróprio', ofensa_ou_assedio: 'Ofensa ou assédio', spam: 'Propaganda repetida (spam)', outro: 'Outro',
};

/** As três formas de ver o feed (V5). Para você: relevância; Seguindo: quem você segue e suas conexões; Recentes: ordem de chegada. */
export type FeedMode = 'para_voce' | 'seguindo' | 'recentes' | 'bairro';
export const FEED_MODES: { key: FeedMode; label: string; param: string | null }[] = [
  { key: 'para_voce', label: 'Para você', param: null },
  { key: 'seguindo', label: 'Seguindo', param: 'seguindo' },
  { key: 'recentes', label: 'Recentes', param: 'recentes' },
  { key: 'bairro', label: 'Meu bairro', param: 'meu-bairro' },
];

/** Filtros do feed lidos da URL (?aba=&tipo=&categoria=&bairro=). Valores inválidos são ignorados. `?seguindo=1` (links antigos) abre Seguindo. */
export interface FeedFilters { mode: FeedMode; kind: PostKind | null; category: string | null; neighborhood: number | null; following: boolean }
export function readFilters(sp: Record<string, string | string[] | undefined>): FeedFilters {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const tipo = one(sp.tipo);
  const cat = one(sp.categoria);
  const bairro = Number(one(sp.bairro));
  const aba = one(sp.aba);
  const mode: FeedMode = one(sp.seguindo) === '1' ? 'seguindo' : FEED_MODES.find((m) => m.param === aba)?.key ?? 'para_voce';
  return {
    mode,
    kind: isKind(tipo) ? tipo : null,
    category: /^[a-z0-9-]{1,60}$/.test(cat) ? cat : null,
    neighborhood: Number.isInteger(bairro) && bairro > 0 ? bairro : null,
    following: mode === 'seguindo',
  };
}
/** Query string do feed (sem `?`), mantendo os filtros e trocando os que forem passados. `pages` = quantas páginas mostrar. */
export function feedQuery(f: FeedFilters, change: Partial<FeedFilters> & { pages?: number } = {}): string {
  const n = { ...f, ...change };
  const mode: FeedMode = change.following !== undefined ? (change.following ? 'seguindo' : 'para_voce') : n.mode;
  const q = new URLSearchParams();
  const param = FEED_MODES.find((m) => m.key === mode)?.param;
  if (param) q.set('aba', param);
  if (n.kind) q.set('tipo', n.kind);
  if (n.category) q.set('categoria', n.category);
  if (n.neighborhood) q.set('bairro', String(n.neighborhood));
  if (change.pages && change.pages > 1) q.set('pagina', String(change.pages));
  return q.toString();
}
/** Vídeos por página na área Vídeos. */
export const VIDEOS_PAGE = 6;
/** Publicações por página no feed da Início. */
export const FEED_PAGE = 12;
/** Cursor da próxima página: posição (Para você) ou data + id da última publicação (Seguindo e Recentes). */
export function nextCursor(mode: FeedMode, posts: { createdAt: string; id: string }[], offset: number): string {
  if (mode === 'para_voce') return `o${offset + posts.length}`;
  const last = posts[posts.length - 1];
  return `${last.createdAt}_${last.id}`;
}
/** Monta a URL do feed (a Início) mantendo os filtros. */
export function feedHref(f: FeedFilters, change: Partial<FeedFilters> & { pages?: number } = {}): string {
  const s = feedQuery(f, change);
  return s ? `/?${s}` : '/';
}
/** Filtros de conteúdo (tipo, categoria, bairro). Trocar de aba não conta como filtro. */
export const hasFilters = (f: FeedFilters) => !!(f.kind || f.category || f.neighborhood);
/** Cursor estável de paginação: data + id da última publicação. */
export function encodeCursor(p: { createdAt: string; id: string }): string { return `${p.createdAt}_${p.id}`; }
export function decodeCursor(c: string | undefined): { before: string; beforeId: string } | null {
  const m = /^(.+)_([0-9a-f-]{36})$/.exec(c ?? '');
  if (!m || Number.isNaN(Date.parse(m[1]))) return null;
  return { before: m[1], beforeId: m[2] }; // texto do banco (microssegundos preservados)
}

/** Data e horário completos, no horário de Campo Grande ("30 de nov. de 2026, 14:05"). */
export function fullDate(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Campo_Grande' });
}
/** "há 5 min", "há 2 h", "ontem", "12 de nov." — horário de Campo Grande. */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 172800) return 'ontem';
  return new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', timeZone: 'America/Campo_Grande' });
}
