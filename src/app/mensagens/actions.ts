'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { socialError, withMediaUrls, type MessageRow } from '@/lib/social';
import { AUDIO_MAX_SECONDS } from '@/lib/message-media';

const Conv = z.string().uuid();
const Media = z.object({ kind: z.enum(['foto', 'audio']), path: z.string().min(10).max(200), seconds: z.number().int().min(1).max(AUDIO_MAX_SECONDS).optional() });

/** Envia uma mensagem (texto e/ou foto ou áudio já enviado) e devolve as novas desde `after` (inclusive a enviada). */
export async function sendMessage(conv: string, body: string, after: number, media?: { kind: 'foto' | 'audio'; path: string; seconds?: number }): Promise<{ error?: string; messages?: MessageRow[] }> {
  const id = Conv.safeParse(conv);
  if (!id.success) return { error: 'Conversa inválida.' };
  const m = media ? Media.safeParse(media) : null;
  if (m && !m.success) return { error: socialError('invalid_media') };
  const sb = await createClient();
  const { error } = await sb.rpc('send_message', {
    p_conv: id.data, p_body: String(body ?? '').slice(0, 2100),
    p_media_kind: m?.data?.kind ?? null, p_media_path: m?.data?.path ?? null, p_media_seconds: m?.data?.seconds ?? null,
  });
  if (error) return { error: socialError(error.message) };
  return pollMessages(id.data, after);
}

/** Busca as mensagens novas (o chat chama de tempos em tempos) e marca como lidas. */
export async function pollMessages(conv: string, after: number): Promise<{ error?: string; messages?: MessageRow[] }> {
  const id = Conv.safeParse(conv);
  if (!id.success) return { error: 'Conversa inválida.' };
  const sb = await createClient();
  const { data, error } = await sb.rpc('conversation_messages', { p_conv: id.data, p_after: Math.max(0, Math.floor(Number(after) || 0)) });
  if (error) return { error: socialError(error.message) };
  const rows = (data ?? []) as MessageRow[];
  if (rows.some((r) => !r.mine)) await sb.rpc('mark_conversation_read', { p_conv: id.data });
  return { messages: await withMediaUrls(rows) };
}

export async function reportMessage(messageId: number, reason: string): Promise<{ error?: string; ok?: boolean }> {
  const sb = await createClient();
  const { error } = await sb.rpc('report_message', { p_message: messageId, p_reason: reason });
  return error ? { error: socialError(error.message) } : { ok: true };
}

export type GroupState = { error?: string } | undefined;

/** Cria o grupo com as conexões escolhidas e abre a conversa. */
export async function createGroup(_: GroupState, form: FormData): Promise<GroupState> {
  const sb = await createClient();
  const members = form.getAll('member').map(String).filter((x) => Conv.safeParse(x).success);
  const { data, error } = await sb.rpc('create_group', { p_title: String(form.get('title') ?? ''), p_members: members });
  if (error || !data) return { error: socialError(error?.message) };
  redirect(`/mensagens/${data}`);
}

const go = (conv: string, msg: string, ok = true): never => redirect(`/mensagens/${conv}?${ok ? 'ok' : 'erro'}=${encodeURIComponent(msg)}`);

/** Ações do grupo: adicionar, tirar, mudar o nome e sair. */
export async function groupAction(form: FormData) {
  const conv = Conv.parse(form.get('conv'));
  const op = String(form.get('op'));
  const sb = await createClient();
  revalidatePath(`/mensagens/${conv}`);
  revalidatePath('/mensagens');
  if (op === 'sair') {
    const { error } = await sb.rpc('leave_group', { p_conv: conv });
    if (error) go(conv, socialError(error.message), false);
    redirect(`/mensagens?ok=${encodeURIComponent('Você saiu do grupo.')}`);
  }
  if (op === 'renomear') {
    const { error } = await sb.rpc('rename_group', { p_conv: conv, p_title: String(form.get('title') ?? '') });
    go(conv, error ? socialError(error.message) : 'Nome do grupo atualizado.', !error);
  }
  const user = Conv.safeParse(form.get('user'));
  if (!user.success) go(conv, 'Escolha uma pessoa.', false);
  const { error } = await sb.rpc(op === 'tirar' ? 'group_remove_member' : 'group_add_member', { p_conv: conv, p_user: user.data });
  go(conv, error ? socialError(error.message) : op === 'tirar' ? 'Pessoa retirada do grupo.' : 'Pessoa adicionada ao grupo.', !error);
}
