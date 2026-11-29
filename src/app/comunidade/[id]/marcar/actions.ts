'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const ERR: Record<string, string> = {
  not_allowed: 'Só quem publicou pode marcar o cliente.',
  not_a_work_post: 'Só dá para marcar o cliente numa publicação de trabalho.',
  already_tagged: 'O cliente já confirmou e avaliou este trabalho.',
  invalid_booking: 'Escolha um pedido concluído com você.',
};
const msg = (e: { message?: string } | null) => ERR[Object.keys(ERR).find((k) => e?.message?.includes(k)) ?? ''] ?? 'Não deu para salvar agora. Tente de novo.';
const back = (post: string, q: string) => `/comunidade/${post}/marcar?${q}`;

/** Marca o cliente de um pedido concluído, ou (sem pedido) cria o link de convite. */
export async function tagClient(form: FormData) {
  const post = z.string().uuid().parse(form.get('post'));
  const booking = z.string().uuid().optional().safeParse(form.get('booking') || undefined);
  const supabase = await createClient();
  const { error } = await supabase.rpc('tag_client', { p_post: post, p_booking: booking.success ? booking.data ?? null : null });
  if (error) redirect(back(post, `erro=${encodeURIComponent(msg(error))}`));
  redirect(back(post, `ok=${booking.success && booking.data ? 'marcado' : 'link'}`));
}

/** Desfaz a marcação que ainda não foi respondida. */
export async function untagClient(form: FormData) {
  const post = z.string().uuid().parse(form.get('post'));
  const supabase = await createClient();
  const { error } = await supabase.rpc('untag_client', { p_post: post });
  if (error) redirect(back(post, `erro=${encodeURIComponent(msg(error))}`));
  redirect(back(post, 'ok=desfeito'));
}
