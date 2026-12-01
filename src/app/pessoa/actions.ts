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
  return /^\/(pessoa|conexoes|mensagens|p|rede)(\/[a-z0-9-]*)?$/.test(b) ? b : fallback;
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

// ------------------------------------------------------------ V5, Fase 3: habilidades e recomendações
export type RecResult = { ok: boolean; message?: string };
const msgOf = (e: { message: string; code?: string } | null, fallback: string) =>
  !e ? undefined : (e.code === '23514' || e.code === '54000' || e.code === '42501') && !/not_allowed/.test(e.message) ? e.message : fallback;

function revalidateProfile(user: string) {
  revalidatePath(`/pessoa/${user}`);
  revalidatePath('/p/[slug]', 'page');
}

/** Confirma (ou desfaz) uma habilidade de uma conexão. */
export async function endorseSkill(user: string, skill: string, on: boolean): Promise<RecResult> {
  if (!Id.safeParse(user).success || !skill || skill.length > 40) return { ok: false };
  const { error } = await (await createClient()).rpc('endorse_skill', { p_user: user, p_skill: skill, p_on: on });
  if (error) return { ok: false, message: msgOf(error, 'Não foi possível confirmar agora.') ?? 'Não foi possível confirmar agora.' };
  revalidateProfile(user);
  return { ok: true };
}

/** Escreve ou edita a própria recomendação para uma pessoa. */
export async function writeRecommendation(_: RecResult | undefined, form: FormData): Promise<RecResult> {
  const user = String(form.get('pessoa') ?? '');
  if (!Id.safeParse(user).success) return { ok: false, message: 'Pessoa inválida.' };
  const relation = String(form.get('relacao') ?? '');
  const body = String(form.get('texto') ?? '').trim();
  if (body.length < 20) return { ok: false, message: 'Escreva pelo menos 20 letras: conte como foi o trabalho ou a convivência.' };
  const { error } = await (await createClient()).rpc('write_recommendation', { p_user: user, p_relation: relation, p_body: body });
  if (error) return { ok: false, message: msgOf(error, 'Não foi possível salvar agora.') ?? 'Não foi possível salvar agora.' };
  revalidateProfile(user);
  return { ok: true, message: 'Recomendação publicada. Obrigado por ajudar quem trabalha bem.' };
}

export async function deleteMyRecommendation(user: string): Promise<RecResult> {
  if (!Id.safeParse(user).success) return { ok: false };
  const { error } = await (await createClient()).rpc('delete_my_recommendation', { p_user: user });
  revalidateProfile(user);
  return { ok: !error };
}

export async function setRecommendationHidden(id: string, hidden: boolean, user: string): Promise<RecResult> {
  if (!Id.safeParse(id).success) return { ok: false };
  const { error } = await (await createClient()).rpc('set_recommendation_hidden', { p_id: id, p_hidden: hidden });
  revalidateProfile(user);
  return { ok: !error };
}

export async function reportRecommendation(id: string, reason: string): Promise<RecResult> {
  if (!Id.safeParse(id).success) return { ok: false };
  const { error } = await (await createClient()).rpc('report_recommendation', { p_id: id, p_reason: reason });
  return error ? { ok: false, message: 'Não foi possível enviar a denúncia.' } : { ok: true, message: 'Denúncia enviada. A equipe vai analisar, e quem denuncia não é identificado.' };
}

/** Equipe: manter ou remover uma recomendação denunciada. */
export async function adminRecommendationAction(form: FormData) {
  const id = String(form.get('id') ?? '');
  const op = String(form.get('op') ?? '');
  if (!Id.safeParse(id).success || !['remover', 'manter'].includes(op)) return;
  await (await createClient()).rpc('admin_recommendation_action', { p_id: id, p_op: op, p_note: String(form.get('note') ?? '') });
  revalidatePath('/admin');
}

/** Escolhe (ou tira) um trabalho próprio para o portfólio. */
export async function togglePortfolio(postId: string, on: boolean): Promise<RecResult> {
  if (!Id.safeParse(postId).success) return { ok: false };
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false };
  const { error } = on
    ? await sb.from('portfolio_pins').insert({ owner_id: user.id, post_id: postId })
    : await sb.from('portfolio_pins').delete().eq('owner_id', user.id).eq('post_id', postId);
  if (error && error.code !== '23505') return { ok: false, message: error.code === '54000' ? 'Limite de 30 trabalhos no portfólio.' : 'Não foi possível agora.' };
  revalidateProfile(user.id);
  return { ok: true };
}

/** "Agora não" numa sugestão de conexão: a pessoa some das sugestões por 90 dias (V5, Fase 5). */
export async function dismissSuggestion(form: FormData) {
  const user = Id.parse(form.get('pessoa'));
  const sb = await createClient();
  const { data: { user: me } } = await sb.auth.getUser();
  if (!me) redirect('/entrar?next=/rede');
  const to = back(form, '/rede');
  const { error } = await sb.from('suggestion_dismissals').insert({ user_id: me.id, dismissed_id: user });
  if (error && error.code !== '23505') go(to, 'erro', 'Não foi possível agora.');
  go(to, 'ok', 'Pronto, essa pessoa não aparece nas sugestões por 90 dias.');
}
