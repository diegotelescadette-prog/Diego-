'use server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { socialError, type MessageRow } from '@/lib/social';

const Conv = z.string().uuid();

/** Envia uma mensagem e devolve as novas desde `after` (inclusive a enviada). */
export async function sendMessage(conv: string, body: string, after: number): Promise<{ error?: string; messages?: MessageRow[] }> {
  const id = Conv.safeParse(conv);
  if (!id.success) return { error: 'Conversa inválida.' };
  const sb = await createClient();
  const { error } = await sb.rpc('send_message', { p_conv: id.data, p_body: String(body ?? '').slice(0, 2100) });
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
  return { messages: rows };
}

export async function reportMessage(messageId: number, reason: string): Promise<{ error?: string; ok?: boolean }> {
  const sb = await createClient();
  const { error } = await sb.rpc('report_message', { p_message: messageId, p_reason: reason });
  return error ? { error: socialError(error.message) } : { ok: true };
}
