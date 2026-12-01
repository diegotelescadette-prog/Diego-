import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { photoUrl } from '@/lib/data';

export type ConnState = 'eu' | 'nenhuma' | 'enviada' | 'recebida' | 'conectados' | 'bloqueado';
export interface MemberCard {
  id: string; name: string; neighborhood: string | null; since: string; connections: number;
  state: ConnState; provider_slug: string | null; can_message: boolean; absences?: number;
}
export interface ConnectionRow { user_id: string; name: string; neighborhood: string | null; status: 'pendente' | 'aceita'; incoming: boolean; since: string; provider_slug: string | null }
export interface InboxRow { conversation_id: string; other_id: string | null; other_name: string; last_body: string; last_at: string; last_mine: boolean; unread: number; blocked: boolean;
  is_group: boolean; members: number; last_sender: string | null }
export interface MessageRow {
  id: number; sender_id: string; body: string; alert: 'dinheiro' | null; removed: boolean; created_at: string; mine: boolean;
  sender_name: string; media_kind: 'foto' | 'audio' | null; media_path: string | null; media_seconds: number | null; media_url?: string | null;
  system: string | null;
}
export interface ConversationInfo { id: string; is_group: boolean; title: string | null; admin: boolean; members: { id: string; name: string; me: boolean; admin: boolean }[] }
export interface CommunityRow {
  id: string; slug: string; name: string; kind: CommunityKind; about: string | null; open: boolean;
  members: number; posts_week: number; my_status: 'ativo' | 'pendente' | null; my_role: CommunityRole | null;
}
export type CommunityKind = 'bairro' | 'profissao' | 'interesse' | 'empreendedores' | 'compra_venda' | 'eventos';
export type CommunityRole = 'membro' | 'moderador' | 'admin';
export interface CommunityPage {
  id: string; slug: string; name: string; kind: CommunityRow['kind']; about: string | null; open: boolean; members: number;
  my_status: 'ativo' | 'pendente' | null; my_role: CommunityRole | null; can_moderate: boolean; visible: boolean;
  pending: { user_id: string; name: string }[] | null; moderators: string[];
  rules: string | null; photo_path: string | null; cover_path: string | null; can_admin: boolean;
}
export interface CommunityPerson { user_id: string; name: string; photo: string | null; role: CommunityRole; joined_at: string }
export interface CommunityReport { post_id: string; author_name: string; body: string; reasons: string[]; reports: number; last_at: string }
export interface RecommendedCommunity { id: string; slug: string; name: string; kind: CommunityKind; about: string | null; open: boolean; photo: string | null; members: number; friends: number; reason: string }

export const KIND_COMMUNITY: Record<CommunityKind, string> = {
  bairro: 'Bairro', profissao: 'Profissão', interesse: 'Grupo', empreendedores: 'Empreendedores', compra_venda: 'Compra e venda', eventos: 'Eventos',
};

export async function getMemberCard(id: string): Promise<MemberCard | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const { data } = await (await createClient()).rpc('member_card', { p_user: id });
  return (data as MemberCard | null) ?? null;
}

export async function getConnections(): Promise<ConnectionRow[]> {
  const { data } = await (await createClient()).rpc('my_connections');
  return (data ?? []) as ConnectionRow[];
}

export async function getInbox(): Promise<InboxRow[]> {
  const { data } = await (await createClient()).rpc('inbox');
  return ((data ?? []) as InboxRow[]).map((r) => ({ ...r, unread: Number(r.unread), members: Number(r.members) }));
}

export async function getUnreadMessages(): Promise<number> {
  const { data } = await (await createClient()).rpc('unread_messages');
  return Number(data ?? 0);
}

/** A conversa (só para quem participa) com a outra pessoa e as mensagens. */
export async function getConversation(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const { data: inf } = await sb.rpc('conversation_info', { p_conv: id });
  const info = inf as ConversationInfo | null;
  if (!info) return null;
  const otherId = info.is_group ? null : info.members.find((m) => !m.me)?.id ?? null;
  const [{ data: msgs }, other] = await Promise.all([
    sb.rpc('conversation_messages', { p_conv: id, p_after: 0 }),
    otherId ? getMemberCard(otherId) : Promise.resolve(null),
  ]);
  await sb.rpc('mark_conversation_read', { p_conv: id });
  return { id, info, otherId, other, messages: await withMediaUrls((msgs ?? []) as MessageRow[]) };
}

export async function getCommunities(q?: string): Promise<CommunityRow[]> {
  const { data } = await (await createClient()).rpc('community_list', { p_q: q || null });
  return ((data ?? []) as CommunityRow[]).map((c) => ({ ...c, members: Number(c.members), posts_week: Number(c.posts_week) }));
}

export async function getCommunity(slug: string): Promise<CommunityPage | null> {
  if (!/^[a-z0-9-]{3,70}$/.test(slug)) return null;
  const { data } = await (await createClient()).rpc('community_page', { p_slug: slug });
  return (data as CommunityPage | null) ?? null;
}

/** Mensagem amigável para os códigos das funções sociais. */
export function socialError(m: string | undefined): string {
  const t = m ?? '';
  if (t.includes('blocked_word')) return 'Quer reescrever com mais carinho? Algumas palavras não são aceitas no Próximo.';
  if (t.includes('too_many_members')) return 'O grupo pode ter até 31 pessoas.';
  if (t.includes('too_many')) return 'Muitas tentativas em pouco tempo. Espere um pouco e tente de novo.';
  if (t.includes('blocked')) return 'Não é possível conversar com esta pessoa.';
  if (t.includes('too_long')) return 'Texto muito longo.';
  if (t.includes('empty')) return 'Escreva a mensagem.';
  if (t.includes('too_few')) return 'Escolha pelo menos duas conexões para o grupo.';
  if (t.includes('invalid_title')) return 'O nome do grupo precisa ter de 2 a 60 letras.';
  if (t.includes('invalid_media')) return 'Não foi possível anexar o arquivo. Tente de novo.';
  if (t.includes('last_moderator')) return 'Antes de sair, escolha outra pessoa para moderar o grupo.';
  if (t.includes('invalid_name')) return 'O nome do grupo precisa ter de 3 a 60 letras.';
  if (t.includes('not_allowed') || t.includes('42501')) return 'Você não tem permissão para isso.';
  if (t.includes('not_found')) return 'Não encontramos o que você procurou.';
  return 'Não deu certo agora. Tente de novo.';
}

/** Links temporários (6 h) para as fotos e áudios das mensagens que a consulta já liberou (só para quem está na conversa). */
export async function withMediaUrls(rows: MessageRow[]): Promise<MessageRow[]> {
  const paths = rows.flatMap((r) => (r.media_path ? [r.media_path] : []));
  if (!paths.length) return rows;
  const urls = new Map<string, string>();
  try {
    const { data } = await createAdminClient().storage.from('message-media').createSignedUrls(paths, 6 * 3600);
    for (const d of data ?? []) if (d.path && d.signedUrl) urls.set(d.path, d.signedUrl);
  } catch { /* sem chave do servidor: a mensagem aparece sem o arquivo */ }
  return rows.map((r) => ({ ...r, media_url: r.media_path ? urls.get(r.media_path) ?? null : null }));
}

/** Quem participa do grupo (só para quem pode ver o grupo). */
export async function getCommunityPeople(id: string): Promise<CommunityPerson[]> {
  const { data } = await (await createClient()).rpc('community_people', { p_community: id });
  return ((data ?? []) as CommunityPerson[]).map((p) => ({ ...p, photo: photoUrl(p.photo ?? null) }));
}
/** Denúncias abertas das publicações do grupo (só para quem modera). */
export async function getCommunityReports(id: string): Promise<CommunityReport[]> {
  const { data } = await (await createClient()).rpc('community_reports', { p_community: id });
  return ((data ?? []) as CommunityReport[]).map((r) => ({ ...r, reports: Number(r.reports) }));
}
/** Comunidades recomendadas (bairro, profissão, conexões e movimento). */
export async function getRecommendedCommunities(): Promise<RecommendedCommunity[]> {
  const { data } = await (await createClient()).rpc('recommended_communities');
  return ((data ?? []) as (Omit<RecommendedCommunity, 'photo'> & { photo_path: string | null })[]).map((c) => ({
    id: c.id, slug: c.slug, name: c.name, kind: c.kind, about: c.about, open: c.open, photo: photoUrl(c.photo_path),
    members: Number(c.members), friends: Number(c.friends), reason: c.reason,
  }));
}
