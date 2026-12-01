'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { hitLimit } from '@/lib/rate-limit';
import { isReaction, MEMBER_KINDS, POST_LIMITS, POST_REPORT_REASON, PROVIDER_KINDS, type ReactionKind } from '@/lib/posts-shared';
import { forbiddenPromise } from '@/lib/verification';

export type Result = { ok?: boolean; message?: string; id?: string; login?: boolean };

const Media = z.object({ kind: z.enum(['foto', 'video']), path: z.string().max(200), label: z.enum(['antes', 'depois']).nullable().optional() });
const MediaList = z.array(Media).max(POST_LIMITS.photos);

const PostInput = z.object({
  kind: z.enum(['dia_a_dia', 'trabalho', 'divulgacao', 'pedido']),
  body: z.string().max(POST_LIMITS.body),
  serviceId: z.number().int().positive().nullable(),
  categoryId: z.number().int().positive().nullable(),
  neighborhoodId: z.number().int().positive().nullable(),
  price: z.string().max(POST_LIMITS.price).nullable(),
  media: MediaList,
  publicName: z.string().max(60).optional(),
  bookingId: z.string().uuid().optional(),
  communityId: z.string().uuid().optional(),
  shopId: z.string().uuid().optional(),
  audience: z.enum(['publico', 'conexoes']).optional(),
  /** Trabalho: quando foi feito (AAAA-MM-DD). */
  doneOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  /** Enquete (só em publicações de grupo). */
  poll: z.object({ question: z.string().max(140), options: z.array(z.string().max(60)).max(5), days: z.number().int().min(1).max(7) }).optional(),
});
export type PostInputT = z.infer<typeof PostInput>;

function refresh(postId?: string) {
  revalidatePath('/');
  revalidatePath('/publicar');
  revalidatePath('/minhas-publicacoes');
  if (postId) revalidatePath(`/comunidade/${postId}`);
}

function checkMedia(kind: string, media: z.infer<typeof MediaList>, userId: string): string | null {
  const videos = media.filter((m) => m.kind === 'video').length;
  if (videos > 1 || (videos === 1 && media.length > 1)) return 'Use um vídeo OU até 6 fotos.';
  if (media.some((m) => !m.path.startsWith(`${userId}/`))) return 'Arquivo inválido.';
  if (kind === 'trabalho' && media.length === 0) return 'Adicione de 1 a 6 fotos do trabalho (ou um vídeo).';
  return null;
}

function friendly(code: string | undefined, msg: string | undefined): string {
  if (code === '54000') return 'Limite de 10 publicações por dia.';
  if (msg?.includes('not_member')) return 'Entre na comunidade para publicar nela.';
  if (code === '42501') return 'Publique seu perfil de prestador e confirme onde atende antes de mostrar trabalhos.';
  if (code === '23514' && msg) return msg.replace(/\.$/, '') + '.';
  return 'Não foi possível publicar. Tente novamente.';
}

async function saveName(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, name: string | undefined): Promise<string | null> {
  if (name === undefined) return null;
  const n = name.trim();
  if (n.length < 2 || n.length > 60) return 'Informe seu nome público (2 a 60 letras).';
  const { error } = await supabase.from('member_names').upsert({ user_id: userId, name: n, updated_at: new Date().toISOString() });
  if (error?.message.includes('carinho')) return error.message;
  return error ? 'Não foi possível salvar seu nome.' : null;
}

/**
 * Cria a publicação com as mídias já enviadas (fotos pela rota de upload; vídeo direto ao storage).
 * `token` torna o envio idempotente: repetir com o mesmo token devolve a mesma publicação.
 */
export async function createPost(raw: PostInputT & { token: string }): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true, message: 'Entre para publicar.' };
  const token = z.string().uuid().safeParse(raw.token);
  const parsed = PostInput.safeParse(raw);
  if (!token.success || !parsed.success) return { message: 'Confira os campos e tente de novo.' };
  const p = parsed.data;
  const body = p.body.trim();

  const { data: existing } = await supabase.from('posts').select('id').eq('author_id', user.id).eq('client_token', token.data).maybeSingle();
  if (existing) return { ok: true, id: existing.id };

  const mErr = checkMedia(p.kind, p.media, user.id);
  if (mErr) return { message: mErr };
  if (PROVIDER_KINDS.includes(p.kind) && !p.serviceId) return { message: 'Escolha o serviço.' };
  if (p.kind === 'pedido' && !p.serviceId && !p.categoryId) return { message: 'Escolha o serviço ou a categoria.' };
  if (p.kind === 'dia_a_dia' && !body && !p.media.length) return { message: 'Escreva algo ou adicione uma foto ou vídeo.' };
  if (p.kind !== 'trabalho' && p.kind !== 'dia_a_dia' && body.length < 10) return { message: p.kind === 'pedido' ? 'Descreva o que você precisa (pelo menos 10 letras).' : 'Escreva o texto da divulgação (pelo menos 10 letras).' };
  const promise = forbiddenPromise(`${body} ${p.price ?? ''}`);
  if (promise) return { message: promise };
  const nameErr = MEMBER_KINDS.includes(p.kind) ? await saveName(supabase, user.id, p.publicName) : null;
  if (nameErr) return { message: nameErr };
  if (!(await hitLimit('post', user.id, 20, 86400))) return { message: 'Muitas publicações hoje. Tente amanhã.' };

  const { data: post, error } = await supabase.from('posts').insert({
    author_id: user.id, kind: p.kind, body, service_id: p.serviceId, category_id: p.serviceId ? null : p.categoryId,
    neighborhood_id: p.neighborhoodId, price_label: p.kind === 'divulgacao' ? (p.price?.trim() || null) : null, client_token: token.data,
    ...(p.kind === 'trabalho' && p.bookingId ? { booking_id: p.bookingId } : {}),
    ...(p.kind === 'trabalho' && p.doneOn ? { done_on: p.doneOn } : {}),
    ...(p.communityId ? { community_id: p.communityId } : { audience: p.audience ?? 'publico' }),
    ...(p.shopId && p.kind === 'dia_a_dia' && !p.communityId ? { shop_id: p.shopId } : {}),
  }).select('id').single();
  if (error || !post) {
    if (error?.code === '23505') {
      const { data: again } = await supabase.from('posts').select('id').eq('author_id', user.id).eq('client_token', token.data).maybeSingle();
      if (again) return { ok: true, id: again.id };
    }
    return { message: friendly(error?.code, error?.message) };
  }
  if (p.media.length) {
    const { error: e2 } = await supabase.from('post_media').insert(p.media.map((m, i) => ({ post_id: post.id, kind: m.kind, path: m.path, sort: i, label: m.kind === 'foto' ? m.label ?? null : null })));
    if (e2) {
      await supabase.from('posts').delete().eq('id', post.id);
      return { message: 'Não foi possível anexar as fotos ou o vídeo. Tente de novo.' };
    }
  }
  if (p.poll && p.communityId) {
    const { error: e3 } = await supabase.rpc('create_poll', { p_post: post.id, p_question: p.poll.question, p_options: p.poll.options, p_days: p.poll.days });
    if (e3) {
      await supabase.from('posts').delete().eq('id', post.id);
      return { message: e3.code === '23514' || e3.code === '42501' ? e3.message : 'Não foi possível criar a enquete. Tente de novo.' };
    }
  }
  refresh(post.id);
  return { ok: true, id: post.id };
}

/** O autor edita texto, serviço, bairro, preço e as fotos (ordem, capa, Antes/Depois, incluir e tirar). */
export async function updatePost(postId: string, raw: PostInputT): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true, message: 'Entre para editar.' };
  const id = z.string().uuid().safeParse(postId);
  const parsed = PostInput.safeParse(raw);
  if (!id.success || !parsed.success) return { message: 'Confira os campos e tente de novo.' };
  const p = parsed.data;
  const { data: cur } = await supabase.from('posts').select('id, kind, status').eq('id', id.data).eq('author_id', user.id).maybeSingle();
  if (!cur) return { message: 'Só o autor pode editar esta publicação.' };
  if (cur.status !== 'publicado') return { message: 'Esta publicação foi removida pela moderação.' };
  const mErr = checkMedia(cur.kind, p.media, user.id);
  if (mErr) return { message: mErr };
  const body = p.body.trim();
  if (cur.kind === 'dia_a_dia' && !body && !p.media.length) return { message: 'Escreva algo ou deixe uma foto ou vídeo.' };
  if (cur.kind !== 'trabalho' && cur.kind !== 'dia_a_dia' && body.length < 10) return { message: 'Escreva pelo menos 10 letras.' };
  const promise = forbiddenPromise(`${body} ${p.price ?? ''}`);
  if (promise) return { message: promise };

  const { error } = await supabase.from('posts').update({
    body, service_id: p.serviceId, category_id: p.serviceId ? null : p.categoryId, neighborhood_id: p.neighborhoodId,
    price_label: cur.kind === 'divulgacao' ? (p.price?.trim() || null) : null,
    ...(p.audience ? { audience: p.audience } : {}),
    ...(cur.kind === 'trabalho' && p.doneOn !== undefined ? { done_on: p.doneOn } : {}),
  }).eq('id', id.data).eq('author_id', user.id);
  if (error) return { message: friendly(error.code, error.message) };

  const { data: old } = await supabase.from('post_media').select('id, path').eq('post_id', id.data);
  const keep = new Set(p.media.map((m) => m.path));
  const gone = (old ?? []).filter((m) => !keep.has(m.path));
  if (gone.length) {
    await supabase.from('post_media').delete().in('id', gone.map((m) => m.id));
    await supabase.storage.from('post-media').remove(gone.map((m) => m.path));
  }
  const had = new Map((old ?? []).map((m) => [m.path, m.id]));
  for (const [i, m] of p.media.entries()) {
    const label = m.kind === 'foto' ? m.label ?? null : null;
    const rowId = had.get(m.path);
    const { error: e } = rowId
      ? await supabase.from('post_media').update({ sort: i, label }).eq('id', rowId)
      : await supabase.from('post_media').insert({ post_id: id.data, kind: m.kind, path: m.path, sort: i, label });
    if (e) return { message: 'Não foi possível salvar as fotos. Tente de novo.' };
  }
  refresh(id.data);
  return { ok: true, id: id.data };
}

/** Remove um arquivo enviado que não chegou a ser publicado (foto tirada antes de publicar). */
export async function discardUpload(path: string): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !path.startsWith(`${user.id}/`) || path.length > 200) return { ok: false };
  const { count } = await supabase.from('post_media').select('id', { count: 'exact', head: true }).eq('path', path);
  if (!count) await supabase.storage.from('post-media').remove([path]);
  return { ok: true };
}

/** O autor apaga a publicação e os arquivos dela. */
export async function deletePost(postId: string): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(postId);
  if (!id.success) return { message: 'Publicação inválida.' };
  const { data: media } = await supabase.from('post_media').select('path, posts!inner(author_id)').eq('post_id', id.data).eq('posts.author_id', user.id);
  const { error, count } = await supabase.from('posts').delete({ count: 'exact' }).eq('id', id.data).eq('author_id', user.id);
  if (error || !count) return { message: 'Não foi possível apagar.' };
  if (media?.length) await supabase.storage.from('post-media').remove(media.map((m) => m.path));
  refresh(id.data);
  return { ok: true };
}

/** O autor de um pedido marca (ou desmarca) "Indicação encontrada". */
export async function toggleFound(postId: string, found: boolean): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(postId);
  if (!id.success) return { message: 'Publicação inválida.' };
  const { error, count } = await supabase.from('posts').update({ found }, { count: 'exact' }).eq('id', id.data).eq('author_id', user.id).eq('kind', 'pedido');
  if (error || !count) return { message: 'Não foi possível atualizar.' };
  refresh(id.data);
  return { ok: true };
}

/** Reage à publicação (Valeu, Inspirou, Tô junto ou Indico) ou tira a reação (`null`). */
export async function setReaction(postId: string, reaction: ReactionKind | null): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(postId);
  if (!id.success || (reaction !== null && !isReaction(reaction))) return { message: 'Reação inválida.' };
  if (reaction === null) {
    await supabase.from('post_reactions').delete().eq('post_id', id.data).eq('user_id', user.id);
    return { ok: true };
  }
  const { error } = await supabase.from('post_reactions').insert({ post_id: id.data, user_id: user.id, reaction });
  if (error?.code === '23505') {
    const { error: e2 } = await supabase.from('post_reactions').update({ reaction }).eq('post_id', id.data).eq('user_id', user.id);
    if (e2) return { message: 'Não foi possível reagir.' };
  } else if (error) return { message: 'Não foi possível reagir.' };
  return { ok: true };
}

/** Compatibilidade: "Útil" de antes vira "Valeu". */
export async function toggleUseful(postId: string, on: boolean): Promise<Result> {
  return setReaction(postId, on ? 'valeu' : null);
}

/** Salva ou tira dos salvos. */
export async function toggleSave(postId: string, on: boolean): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(postId);
  if (!id.success) return { message: 'Publicação inválida.' };
  if (on) {
    const { error } = await supabase.from('post_saves').insert({ post_id: id.data, user_id: user.id });
    if (error && error.code !== '23505') return { message: 'Não foi possível salvar.' };
  } else {
    await supabase.from('post_saves').delete().eq('post_id', id.data).eq('user_id', user.id);
  }
  revalidatePath('/favoritos');
  return { ok: true };
}

/** Comenta ou responde (quem não é prestador informa o nome uma vez; o e-mail nunca aparece). Pode indicar um perfil público. */
export async function addComment(_: Result | undefined, form: FormData): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true, message: 'Entre para comentar.' };
  const postId = z.string().uuid().safeParse(form.get('post_id'));
  if (!postId.success) return { message: 'Publicação inválida.' };
  const body = String(form.get('body') ?? '').trim();
  if (!body) return { message: 'Escreva o comentário.' };
  if (body.length > POST_LIMITS.comment) return { message: `Use até ${POST_LIMITS.comment} caracteres.` };
  const parentRaw = form.get('parent_id');
  const parentId = parentRaw ? Number(parentRaw) : null;
  if (parentRaw && !Number.isInteger(parentId)) return { message: 'Comentário inválido.' };
  const prov = String(form.get('provider_id') ?? '');
  const providerId = prov ? z.string().uuid().safeParse(prov) : null;
  if (providerId && !providerId.success) return { message: 'Perfil indicado inválido.' };
  const name = form.get('name');
  const nameErr = typeof name === 'string' ? await saveName(supabase, user.id, name) : null;
  if (nameErr) return { message: nameErr };
  const { error } = await supabase.from('post_comments').insert({
    post_id: postId.data, author_id: user.id, body, parent_id: parentId, provider_id: providerId?.success ? providerId.data : null,
  });
  if (error) {
    if (error.code === '54000') return { message: 'Muitos comentários em pouco tempo. Aguarde um pouco.' };
    if (error.code === '23514') return { message: error.message.includes('carinho') ? error.message : error.message.includes('nome') ? 'Informe seu nome para comentar.' : 'O perfil indicado não está disponível.' };
    return { message: 'Não foi possível comentar.' };
  }
  refresh(postId.data);
  return { ok: true };
}

/** Curte ou tira a curtida de um comentário (sem pontos; o autor do comentário recebe um aviso uma vez só). */
export async function toggleCommentLike(commentId: number, on: boolean): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  if (!Number.isInteger(commentId) || commentId <= 0) return { message: 'Comentário inválido.' };
  if (!on) {
    await supabase.from('post_comment_likes').delete().eq('comment_id', commentId).eq('user_id', user.id);
    return { ok: true };
  }
  const { error } = await supabase.from('post_comment_likes').insert({ comment_id: commentId, user_id: user.id });
  if (error && error.code !== '23505') {
    return { message: error.code === '54000' ? 'Muitas curtidas em pouco tempo. Aguarde um pouco.' : 'Não foi possível curtir.' };
  }
  return { ok: true };
}

const ShareInput = z.object({
  postId: z.string().uuid(),
  body: z.string().max(POST_LIMITS.body),
  audience: z.enum(['publico', 'conexoes']),
});

/**
 * Compartilha uma publicação no próprio feed, com um texto opcional. Só públicas e fora de comunidades;
 * o original é mostrado com os direitos de quem vê, então o compartilhamento nunca abre o que é restrito.
 */
export async function sharePost(raw: { postId: string; body: string; audience: 'publico' | 'conexoes' }): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true, message: 'Entre para compartilhar.' };
  const parsed = ShareInput.safeParse(raw);
  if (!parsed.success) return { message: 'Confira o texto e tente de novo.' };
  const body = parsed.data.body.trim();
  const promise = forbiddenPromise(body);
  if (promise) return { message: promise };
  const { data: existing } = await supabase.from('posts').select('id').eq('author_id', user.id).eq('shared_post_id', parsed.data.postId)
    .eq('status', 'publicado').maybeSingle();
  if (existing) return { ok: true, id: existing.id, message: 'Você já compartilhou esta publicação.' };
  const { data: post, error } = await supabase.from('posts').insert({
    author_id: user.id, kind: 'dia_a_dia', body, audience: parsed.data.audience, shared_post_id: parsed.data.postId,
  }).select('id').single();
  if (error || !post) {
    if (error?.code === '54000') return { message: error.message.includes('compartilhamentos') ? 'Muitos compartilhamentos em pouco tempo. Aguarde um pouco.' : 'Limite de 10 publicações por dia.' };
    if (error?.code === '23505') return { ok: true, message: 'Você já compartilhou esta publicação.' };
    if (error?.code === '23514' && error.message) {
      if (error.message.includes('nome público')) return { message: 'Informe seu nome público no seu perfil para compartilhar.' };
      return { message: error.message.replace(/\.$/, '') + '.' };
    }
    return { message: 'Não foi possível compartilhar. Tente novamente.' };
  }
  refresh(post.id);
  revalidatePath(`/comunidade/${parsed.data.postId}`);
  return { ok: true, id: post.id };
}

/** O autor do comentário corrige o texto. */
export async function editComment(commentId: number, postId: string, body: string): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const text = String(body ?? '').trim();
  if (!text || text.length > POST_LIMITS.comment) return { message: `Escreva de 1 a ${POST_LIMITS.comment} caracteres.` };
  const { error, count } = await supabase.from('post_comments').update({ body: text }, { count: 'exact' }).eq('id', commentId).eq('author_id', user.id);
  if (error || !count) return { message: 'Só quem escreveu pode editar o comentário.' };
  refresh(postId);
  return { ok: true };
}

export async function deleteComment(commentId: number, postId: string): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  await supabase.from('post_comments').delete().eq('id', commentId).eq('author_id', user.id);
  refresh(postId);
  return { ok: true };
}

/** O autor da publicação oculta ou mostra um comentário (fica registrado no histórico). */
export async function hideComment(commentId: number, postId: string, hide: boolean): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('hide_comment', { p_comment: commentId, p_hide: hide });
  if (error) return { message: 'Não foi possível alterar o comentário.' };
  refresh(postId);
  return { ok: true };
}

/** Busca perfis públicos por nome ou serviço, para indicar num comentário. */
export async function findProviders(q: string): Promise<{ id: string; slug: string; name: string; service: string | null }[]> {
  const term = String(q ?? '').trim().slice(0, 60);
  if (term.length < 2) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc('search_providers', { p_q: term, p_limit: 8 });
  return ((data ?? []) as { id: string; slug: string; display_name: string; main_service: string | null }[])
    .map((p) => ({ id: p.id, slug: p.slug, name: p.display_name, service: p.main_service }));
}

export async function reportPost(_: Result | undefined, form: FormData): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true, message: 'Entre para denunciar.' };
  const postId = z.string().uuid().safeParse(form.get('post_id'));
  const commentRaw = form.get('comment_id');
  const commentId = commentRaw ? Number(commentRaw) : null;
  const reason = String(form.get('reason') ?? '');
  const details = String(form.get('details') ?? '').trim();
  if (!postId.success || (commentRaw && !Number.isInteger(commentId))) return { message: 'Item inválido.' };
  if (!(reason in POST_REPORT_REASON)) return { message: 'Escolha o motivo.' };
  if (details.length > 1000) return { message: 'Use até 1000 caracteres.' };
  const { error } = await supabase.from('post_reports').insert({ reporter_id: user.id, post_id: postId.data, comment_id: commentId, reason, details: details || null });
  if (error) {
    if (error.code === '23505') return { message: 'Você já denunciou isto. A moderação vai avaliar.' };
    if (error.code === '54000') return { message: 'Você atingiu o limite diário de denúncias.' };
    return { message: 'Não foi possível enviar a denúncia.' };
  }
  return { ok: true, message: 'Denúncia enviada. Obrigado por ajudar a manter a comunidade segura.' };
}

/** Moderação: ocultar publicação ou comentário (com motivo no histórico), ou marcar a denúncia como improcedente. */
export async function adminPostAction(form: FormData) {
  const supabase = await createClient();
  const op = String(form.get('op') ?? '');
  const note = String(form.get('note') ?? '').trim() || (op === 'improcedente' ? '' : 'Ocultado pela moderação');
  const postId = String(form.get('post_id') ?? '');
  const commentId = form.get('comment_id') ? Number(form.get('comment_id')) : null;
  const reportId = form.get('report_id') ? Number(form.get('report_id')) : null;
  if (op === 'improcedente' && reportId) {
    await supabase.rpc('admin_resolve_post_report', { p_report: reportId, p_status: 'improcedente', p_note: note });
  } else if (op === 'remover' && commentId) {
    await supabase.rpc('admin_remove_comment', { p_comment: commentId, p_note: note });
  } else if (op === 'remover' && postId) {
    // A publicação sai do ar; os arquivos ficam no bucket privado e deixam de receber link.
    await supabase.rpc('admin_remove_post', { p_post: postId, p_note: note });
  }
  revalidatePath('/admin');
  refresh(postId || undefined);
}

/**
 * "Não quero ver isso" (V5, Fase 5): ocultar a publicação do feed, ou mostrar menos do autor por 30 dias.
 * Desfazer apaga a escolha. Só a própria pessoa vê o que ocultou.
 */
export async function hideFromFeed(postId: string, scope: 'post' | 'author', undo = false): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(postId);
  if (!id.success || !['post', 'author'].includes(scope)) return { message: 'Publicação inválida.' };
  let target = id.data;
  if (scope === 'author') {
    const { data: p } = await supabase.from('posts').select('author_id').eq('id', id.data).maybeSingle();
    if (!p) return { message: 'Publicação não encontrada.' };
    if (p.author_id === user.id) return { message: 'Essa publicação é sua.' };
    target = p.author_id as string;
  }
  const col = scope === 'post' ? 'post_id' : 'author_id';
  if (undo) {
    await supabase.from('feed_hides').delete().eq('user_id', user.id).eq(col, target);
  } else {
    if (!(await hitLimit('feed-hide', user.id, 60, 3600))) return { message: 'Muitas escolhas seguidas. Tente de novo mais tarde.' };
    const { error } = await supabase.from('feed_hides').insert({ user_id: user.id, [col]: target });
    if (error && error.code !== '23505') return { message: 'Não foi possível ocultar agora.' };
  }
  return { ok: true };
}
