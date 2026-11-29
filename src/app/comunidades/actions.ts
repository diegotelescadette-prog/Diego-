'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { socialError } from '@/lib/social';

const Id = z.string().uuid();
const Slug = z.string().regex(/^[a-z0-9-]{3,70}$/);
const to = (slug: string, key: 'ok' | 'erro', v: string): never => {
  revalidatePath('/comunidades');
  redirect(`/comunidades/${slug}?${key}=${encodeURIComponent(v)}`);
};

/** Entra na comunidade do bairro ou da profissão (cria na primeira vez). */
export async function joinSuggested(form: FormData) {
  const kind = form.get('tipo') === 'profissao' ? 'profissao' : 'bairro';
  const ref = Number(form.get('ref'));
  const sb = await createClient();
  const { data: id, error } = await sb.rpc('ensure_community', { p_kind: kind, p_ref: ref });
  if (error || !id) redirect(`/comunidades?erro=${encodeURIComponent(socialError(error?.message))}`);
  await sb.rpc('join_community', { p_community: id });
  const { data: c } = await sb.from('communities').select('slug').eq('id', id).single();
  to(c!.slug, 'ok', 'Você entrou na comunidade.');
}

export async function membershipAction(form: FormData) {
  const id = Id.parse(form.get('comunidade'));
  const slug = Slug.parse(form.get('slug'));
  const op = String(form.get('op'));
  const sb = await createClient();
  if (op === 'entrar') {
    const { data, error } = await sb.rpc('join_community', { p_community: id });
    if (error) to(slug, 'erro', socialError(error.message));
    to(slug, 'ok', data === 'pendente' ? 'Pedido enviado. A moderação do grupo vai responder.' : 'Você entrou na comunidade.');
  }
  const { error } = await sb.rpc('leave_community', { p_community: id });
  if (error) to(slug, 'erro', socialError(error.message));
  to(slug, 'ok', op === 'cancelar' ? 'Pedido cancelado.' : 'Você saiu da comunidade.');
}

export async function moderateAction(form: FormData) {
  const id = Id.parse(form.get('comunidade'));
  const slug = Slug.parse(form.get('slug'));
  const sb = await createClient();
  const post = form.get('post');
  if (post) {
    const { error } = await sb.rpc('moderate_community_post', { p_post: Id.parse(post) });
    to(slug, error ? 'erro' : 'ok', error ? socialError(error.message) : 'Publicação ocultada.');
  }
  const user = Id.parse(form.get('pessoa'));
  const op = String(form.get('op'));
  const { error } = await sb.rpc('moderate_member', { p_community: id, p_user: user, p_action: op });
  const msg: Record<string, string> = { aprovar: 'Pedido aprovado.', recusar: 'Pedido recusado.', remover: 'Pessoa removida do grupo.', moderador: 'Agora essa pessoa também modera o grupo.' };
  to(slug, error ? 'erro' : 'ok', error ? socialError(error.message) : msg[op] ?? 'Feito.');
}

export async function createCommunity(_: { error?: string; values?: Record<string, string> } | undefined, form: FormData) {
  const values = { nome: String(form.get('nome') ?? '').trim(), sobre: String(form.get('sobre') ?? '').trim(), tipo: String(form.get('tipo') ?? 'aberto') };
  const sb = await createClient();
  const { data, error } = await sb.rpc('create_community', { p_name: values.nome, p_about: values.sobre, p_open: values.tipo !== 'fechado' });
  if (error || !data) return { error: socialError(error?.message), values };
  revalidatePath('/comunidades');
  redirect(`/comunidades/${data}?ok=${encodeURIComponent('Grupo criado. Você é quem modera.')}`);
}
