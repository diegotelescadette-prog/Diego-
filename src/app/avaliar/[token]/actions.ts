'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const ERR: Record<string, string> = {
  invalid_rating: 'Escolha uma nota de 1 a 5.',
  comment_too_long: 'O comentário pode ter até 500 caracteres.',
  blocked_word: 'O comentário tem uma palavra que não é permitida aqui. Ajuste e envie de novo.',
  already_answered: 'Você já respondeu esta marcação.',
  not_allowed: 'Esta marcação é de outra pessoa.',
};

/** O cliente marcado confirma e avalia, ou recusa a marcação. */
export async function answerTag(form: FormData) {
  const token = z.string().regex(/^[0-9a-f]{32}$/).parse(form.get('token'));
  const accept = form.get('resposta') === 'sim';
  const rating = Number(form.get('nota')) || null;
  const comment = String(form.get('comentario') ?? '').slice(0, 600);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('answer_client_tag', { p_token: token, p_accept: accept, p_rating: accept ? rating : null, p_comment: accept ? comment : null });
  if (error) {
    const key = Object.keys(ERR).find((k) => error.message.includes(k));
    redirect(`/avaliar/${token}?erro=${encodeURIComponent(key ? ERR[key] : 'Não deu para enviar agora. Tente de novo.')}&comentario=${encodeURIComponent(comment.slice(0, 500))}`);
  }
  redirect(`/avaliar/${token}?ok=${data === 'confirmado' ? 'avaliado' : 'recusado'}`);
}
