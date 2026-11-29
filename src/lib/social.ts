import 'server-only';
import { createClient } from '@/lib/supabase/server';

export type ConnState = 'eu' | 'nenhuma' | 'enviada' | 'recebida' | 'conectados' | 'bloqueado';
export interface MemberCard {
  id: string; name: string; neighborhood: string | null; since: string; connections: number;
  state: ConnState; provider_slug: string | null; can_message: boolean; absences?: number;
}
export interface ConnectionRow { user_id: string; name: string; neighborhood: string | null; status: 'pendente' | 'aceita'; incoming: boolean; since: string; provider_slug: string | null }
export interface InboxRow { conversation_id: string; other_id: string; other_name: string; last_body: string; last_at: string; last_mine: boolean; unread: number; blocked: boolean }
export interface MessageRow { id: number; sender_id: string; body: string; alert: 'dinheiro' | null; removed: boolean; created_at: string; mine: boolean }
export interface CommunityRow {
  id: string; slug: string; name: string; kind: 'bairro' | 'profissao' | 'interesse'; about: string | null; open: boolean;
  members: number; posts_week: number; my_status: 'ativo' | 'pendente' | null; my_role: 'membro' | 'moderador' | null;
}
export interface CommunityPage {
  id: string; slug: string; name: string; kind: CommunityRow['kind']; about: string | null; open: boolean; members: number;
  my_status: 'ativo' | 'pendente' | null; my_role: 'membro' | 'moderador' | null; can_moderate: boolean; visible: boolean;
  pending: { user_id: string; name: string }[] | null; moderators: string[];
}

export const KIND_COMMUNITY: Record<CommunityRow['kind'], string> = { bairro: 'Bairro', profissao: 'Profissão', interesse: 'Grupo' };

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
  return ((data ?? []) as InboxRow[]).map((r) => ({ ...r, unread: Number(r.unread) }));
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
  const { data: members } = await sb.from('conversation_members').select('user_id').eq('conversation_id', id);
  if (!members?.length) return null;
  const otherId = members.find((m) => m.user_id !== user.id)?.user_id ?? null;
  const [{ data: msgs }, other] = await Promise.all([
    sb.rpc('conversation_messages', { p_conv: id, p_after: 0 }),
    otherId ? getMemberCard(otherId) : Promise.resolve(null),
  ]);
  await sb.rpc('mark_conversation_read', { p_conv: id });
  return { id, otherId, other, messages: (msgs ?? []) as MessageRow[] };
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
  if (t.includes('too_many')) return 'Muitas tentativas em pouco tempo. Espere um pouco e tente de novo.';
  if (t.includes('blocked')) return 'Não é possível conversar com esta pessoa.';
  if (t.includes('too_long')) return 'Texto muito longo.';
  if (t.includes('empty')) return 'Escreva a mensagem.';
  if (t.includes('last_moderator')) return 'Antes de sair, escolha outra pessoa para moderar o grupo.';
  if (t.includes('invalid_name')) return 'O nome do grupo precisa ter de 3 a 60 letras.';
  if (t.includes('not_allowed') || t.includes('42501')) return 'Você não tem permissão para isso.';
  if (t.includes('not_found')) return 'Não encontramos o que você procurou.';
  return 'Não deu certo agora. Tente de novo.';
}
