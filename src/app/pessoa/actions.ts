'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { socialError } from '@/lib/social';

const Id = z.string().uuid();

/** Volta para a página de onde veio (só caminhos internos conhecidos). */
function back(form: FormData, fallback: string) {
  const b = String(form.get('voltar') ?? '');
  return /^\/(pessoa|conexoes|mensagens|p)(\/[a-z0-9-]*)?$/.test(b) ? b : fallback;
}
function go(path: string, key: 'ok' | 'erro', value: string): never {
  revalidatePath('/conexoes');
  redirect(`${path}?${key}=${encodeURIComponent(value)}`);
}

export async function connectionAction(form: FormData) {
  const user = Id.parse(form.get('pessoa'));
  const op = String(form.get('op'));
  const sb = await createClient();
  const to = back(form, `/pessoa/${user}`);
  let error: { message: string } | null = null;
  let msg = '';
  if (op === 'conectar') {
    const r = await sb.rpc('connect_request', { p_user: user });
    error = r.error; msg = r.data === 'conectados' ? 'Vocês agora estão conectados.' : 'Pedido de conexão enviado.';
  } else if (op === 'aceitar' || op === 'recusar') {
    const r = await sb.rpc('answer_connection', { p_user: user, p_accept: op === 'aceitar' });
    error = r.error; msg = op === 'aceitar' ? 'Vocês agora estão conectados.' : 'Pedido recusado.';
  } else if (op === 'desfazer') {
    error = (await sb.rpc('remove_connection', { p_user: user })).error; msg = 'Conexão desfeita.';
  } else if (op === 'bloquear' || op === 'desbloquear') {
    error = (await sb.rpc('set_block', { p_user: user, p_block: op === 'bloquear' })).error;
    msg = op === 'bloquear' ? 'Pessoa bloqueada. Ela não consegue mais falar com você nem pedir conexão.' : 'Desbloqueada.';
  }
  if (error) go(to, 'erro', socialError(error.message));
  go(to, 'ok', msg);
}

/** Abre a conversa com a pessoa (ou a que já existe) e vai para ela. */
export async function startConversation(form: FormData) {
  const user = Id.parse(form.get('pessoa'));
  const sb = await createClient();
  const { data, error } = await sb.rpc('start_conversation', { p_user: user });
  if (error || !data) go(`/pessoa/${user}`, 'erro', error?.message.includes('not_allowed')
    ? 'Para conversar, conectem-se primeiro (ou contrate um serviço ou tenha um interesse aceito no Comércio).'
    : socialError(error?.message));
  redirect(`/mensagens/${data}`);
}
