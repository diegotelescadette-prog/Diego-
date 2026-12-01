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
    if (form.get('op') === 'manter') {
      const { error } = await sb.rpc('community_dismiss_reports', { p_post: Id.parse(post) });
      to(slug, error ? 'erro' : 'ok', error ? socialError(error.message) : 'Denúncia encerrada. A publicação continua no grupo.');
    }
    const { error } = await sb.rpc('moderate_community_post', { p_post: Id.parse(post) });
    to(slug, error ? 'erro' : 'ok', error ? socialError(error.message) : 'Publicação ocultada.');
  }
  const user = Id.parse(form.get('pessoa'));
  const op = String(form.get('op'));
  const { error } = await sb.rpc('moderate_member', { p_community: id, p_user: user, p_action: op });
  const msg: Record<string, string> = { aprovar: 'Pedido aprovado.', recusar: 'Pedido recusado.', remover: 'Pessoa removida do grupo.', moderador: 'Agora essa pessoa também modera o grupo.', membro: 'Essa pessoa deixou de moderar o grupo.' };
  to(slug, error ? 'erro' : 'ok', error ? socialError(error.message) : msg[op] ?? 'Feito.');
}

const KINDS = ['interesse', 'empreendedores', 'compra_venda', 'eventos'];

export async function createCommunity(_: { error?: string; values?: Record<string, string> } | undefined, form: FormData) {
  const values = {
    nome: String(form.get('nome') ?? '').trim(), sobre: String(form.get('sobre') ?? '').trim(), tipo: String(form.get('tipo') ?? 'aberto'),
    categoria: String(form.get('categoria') ?? 'interesse'), regras: String(form.get('regras') ?? '').trim(),
  };
  if (!KINDS.includes(values.categoria)) return { error: 'Escolha o tipo do grupo.', values };
  const sb = await createClient();
  const { data, error } = await sb.rpc('create_group', {
    p_name: values.nome, p_about: values.sobre, p_open: values.tipo !== 'fechado', p_kind: values.categoria, p_rules: values.regras,
  });
  if (error || !data) return { error: socialError(error?.message), values };
  revalidatePath('/comunidades');
  redirect(`/comunidades/${data}?ok=${encodeURIComponent('Grupo criado. Você é quem administra.')}`);
}

/** O administrador edita apresentação, regras, foto, capa e se o grupo é aberto ou fechado. */
export async function updateCommunity(_: { error?: string } | undefined, form: FormData) {
  const id = Id.parse(form.get('comunidade'));
  const slug = Slug.parse(form.get('slug'));
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect(`/entrar?next=/comunidades/${slug}/editar`);
  const path = (k: string) => {
    const v = String(form.get(k) ?? '');
    if (form.get(`tirar_${k}`) === '1') return '';
    return v && v.startsWith(`${user.id}/`) ? v : null;
  };
  const { error } = await sb.rpc('update_community', {
    p_community: id, p_about: String(form.get('sobre') ?? ''), p_rules: String(form.get('regras') ?? ''),
    p_open: form.get('tipo') !== 'fechado', p_photo: path('foto'), p_cover: path('capa'),
  });
  if (error) return { error: socialError(error.message) };
  to(slug, 'ok', 'Grupo atualizado.');
}

/** Vota (ou troca o voto) numa enquete de grupo. */
export async function votePoll(postId: string, optionId: number): Promise<{ ok: boolean; message?: string }> {
  if (!Id.safeParse(postId).success || !Number.isInteger(optionId)) return { ok: false };
  const { error } = await (await createClient()).rpc('vote_poll', { p_post: postId, p_option: optionId });
  if (error) return { ok: false, message: error.code === '23514' || error.code === '42501' ? error.message : 'Não foi possível votar agora.' };
  return { ok: true };
}
