'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { hitLimit } from '@/lib/rate-limit';
import { forbiddenPromise } from '@/lib/verification';
import { STORY_LIMITS } from '@/lib/stories-shared';
import { isReaction, type ReactionKind } from '@/lib/posts-shared';
import { photoUrl } from '@/lib/data';
import { socialError } from '@/lib/social';

export type StoryResult = { ok?: boolean; message?: string; login?: boolean };

const Input = z.object({
  kind: z.enum(['foto', 'video']),
  path: z.string().max(200),
  caption: z.string().max(STORY_LIMITS.caption),
  publicName: z.string().max(60).optional(),
  audience: z.enum(['publico', 'conexoes']).optional(),
  overlayText: z.string().max(STORY_LIMITS.overlay).optional(),
  overlayStyle: z.enum(['claro', 'escuro', 'marca']).optional(),
});

/** Publica um momento (o arquivo já foi enviado para a pasta da conta). Apaga, de passagem, os arquivos dos seus momentos vencidos. */
export async function createStory(raw: z.infer<typeof Input>): Promise<StoryResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true, message: 'Entre para publicar um momento.' };
  const parsed = Input.safeParse(raw);
  if (!parsed.success || !parsed.data.path.startsWith(`${user.id}/`)) return { message: 'Confira o arquivo e tente de novo.' };
  const p = parsed.data;
  const caption = p.caption.trim();
  const overlay = (p.overlayText ?? '').trim();
  const promise = forbiddenPromise(`${caption} ${overlay}`);
  if (promise) return { message: promise };
  if (p.publicName !== undefined) {
    const n = p.publicName.trim();
    if (n.length < 2 || n.length > 60) return { message: 'Informe seu nome público (2 a 60 letras).' };
    const { error } = await supabase.from('member_names').upsert({ user_id: user.id, name: n, updated_at: new Date().toISOString() });
    if (error) return { message: error.message.includes('carinho') ? error.message : 'Não foi possível salvar seu nome.' };
  }
  if (!(await hitLimit('story', user.id, 20, 86400))) return { message: 'Muitos momentos hoje. Tente amanhã.' };

  const { error } = await supabase.from('stories').insert({
    author_id: user.id, kind: p.kind, path: p.path, caption,
    audience: p.audience ?? 'publico', overlay_text: overlay, overlay_style: p.overlayStyle ?? 'claro',
  });
  if (error) {
    if (error.code === '54000') return { message: 'Limite de 15 momentos por dia.' };
    if (error.code === '23514') return { message: error.message.includes('carinho') ? error.message : 'Informe seu nome público para publicar.' };
    return { message: 'Não foi possível publicar o momento. Tente de novo.' };
  }

  // Limpeza: momentos vencidos da própria conta somem do banco e do armazenamento, menos os guardados num Destaque.
  const { data: expired } = await supabase.from('stories').select('id, path').eq('author_id', user.id).lt('expires_at', new Date().toISOString());
  const { data: kept } = expired?.length
    ? await supabase.from('story_highlight_items').select('story_id').in('story_id', expired.map((o) => o.id))
    : { data: [] as { story_id: string }[] };
  const keep = new Set((kept ?? []).map((k) => k.story_id));
  const old = (expired ?? []).filter((o) => !keep.has(o.id));
  if (old.length) {
    await supabase.storage.from('post-media').remove(old.map((o) => o.path));
    await supabase.from('stories').delete().in('id', old.map((o) => o.id));
  }
  revalidatePath('/comunidade');
  revalidatePath('/');
  return { ok: true };
}

/** O autor apaga o próprio momento (e o arquivo). */
export async function deleteStory(storyId: string): Promise<StoryResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(storyId);
  if (!id.success) return { message: 'Momento inválido.' };
  const { data: s } = await supabase.from('stories').select('path').eq('id', id.data).eq('author_id', user.id).maybeSingle();
  if (!s) return { message: 'Só quem publicou pode apagar.' };
  await supabase.from('stories').delete().eq('id', id.data).eq('author_id', user.id);
  await supabase.storage.from('post-media').remove([s.path]);
  revalidatePath('/comunidade');
  revalidatePath('/');
  return { ok: true };
}

/** Marca como visto (sem login, nada é gravado). */
export async function markSeen(storyId: string): Promise<StoryResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !z.string().uuid().safeParse(storyId).success) return { ok: false };
  const { error } = await supabase.from('story_views').insert({ story_id: storyId, viewer_id: user.id });
  return { ok: !error || error.code === '23505' };
}

const REASONS = ['golpe_ou_cobranca', 'conteudo_improprio', 'ofensa_ou_assedio', 'spam', 'outro'] as const;

/** Denuncia um momento para a moderação. */
export async function reportStory(storyId: string, reason: string): Promise<StoryResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true, message: 'Entre para denunciar.' };
  const id = z.string().uuid().safeParse(storyId);
  const r = z.enum(REASONS).safeParse(reason);
  if (!id.success || !r.success) return { message: 'Escolha o motivo.' };
  const { error } = await supabase.from('story_reports').insert({ reporter_id: user.id, story_id: id.data, reason: r.data });
  if (error?.code === '23505') return { ok: true, message: 'Você já denunciou este momento. A moderação vai avaliar.' };
  if (error?.code === '54000') return { message: 'Você atingiu o limite diário de denúncias.' };
  if (error) return { message: 'Não foi possível enviar a denúncia.' };
  return { ok: true, message: 'Denúncia enviada. A moderação vai avaliar.' };
}

/** Moderação: tirar o momento do ar (com motivo no histórico) ou marcar a denúncia como improcedente. */
export async function adminStoryAction(form: FormData) {
  const supabase = await createClient();
  const op = String(form.get('op') ?? '');
  const storyId = String(form.get('story_id') ?? '');
  const reportId = Number(form.get('report_id') ?? 0);
  if (op === 'remover' && z.string().uuid().safeParse(storyId).success) {
    const note = String(form.get('note') ?? '').trim() || 'Removido pela moderação';
    await supabase.rpc('admin_remove_story', { p_story: storyId, p_note: note });
  } else if (op === 'improcedente' && reportId > 0) {
    await supabase.rpc('admin_resolve_story_report', { p_report: reportId });
  }
  revalidatePath('/admin');
  revalidatePath('/comunidade');
  revalidatePath('/');
}

/** Reage a um momento de outra pessoa (as mesmas 4 reações das publicações); `null` tira a reação. */
export async function reactStory(storyId: string, reaction: ReactionKind | null): Promise<StoryResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(storyId);
  if (!id.success || (reaction !== null && !isReaction(reaction))) return { message: 'Reação inválida.' };
  if (reaction === null) {
    await supabase.from('story_reactions').delete().eq('story_id', id.data).eq('user_id', user.id);
    return { ok: true };
  }
  const { error } = await supabase.from('story_reactions').insert({ story_id: id.data, user_id: user.id, reaction });
  if (error?.code === '23505') {
    const { error: e2 } = await supabase.from('story_reactions').update({ reaction }).eq('story_id', id.data).eq('user_id', user.id);
    if (e2) return { message: 'Não foi possível reagir.' };
  } else if (error) {
    return { message: error.code === '54000' ? 'Muitas reações em pouco tempo. Aguarde um pouco.' : 'Este momento não está mais disponível.' };
  }
  return { ok: true };
}

/**
 * Responde ao momento por mensagem privada (abre ou reaproveita a conversa com o autor).
 * Segue as regras das mensagens: bloqueio impede, e só dá para mandar a quem você pode escrever.
 */
export async function replyStory(storyId: string, text: string): Promise<StoryResult & { conversation?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const id = z.string().uuid().safeParse(storyId);
  const body = String(text ?? '').trim();
  if (!id.success) return { message: 'Momento inválido.' };
  if (!body) return { message: 'Escreva a resposta.' };
  if (body.length > STORY_LIMITS.reply) return { message: `Use até ${STORY_LIMITS.reply} caracteres.` };
  const { data: story } = await supabase.from('stories').select('author_id, caption, overlay_text').eq('id', id.data).maybeSingle();
  if (!story) return { message: 'Este momento não está mais disponível.' };
  if (story.author_id === user.id) return { message: 'Este momento é seu.' };
  const { data: conv, error } = await supabase.rpc('start_conversation', { p_user: story.author_id });
  if (error || !conv) return { message: 'Você ainda não pode mandar mensagem para esta pessoa. Conecte-se com ela primeiro.' };
  const about = (story.overlay_text || story.caption || '').trim();
  const { error: e2 } = await supabase.rpc('send_message', {
    p_conv: conv, p_body: `Respondeu ao seu momento${about ? ` “${about.slice(0, 60)}”` : ''}:\n${body}`,
    p_media_kind: null, p_media_path: null, p_media_seconds: null,
  });
  if (e2) return { message: socialError(e2.message) };
  revalidatePath('/mensagens');
  return { ok: true, message: 'Resposta enviada por mensagem.', conversation: conv as string };
}

export type StoryViewer = { id: string; name: string; photo: string | null; seenAt: string; reaction: ReactionKind | null };

/** Quem viu o momento e como reagiu. Só o autor recebe a lista. */
export async function storyViewers(storyId: string): Promise<StoryViewer[]> {
  const id = z.string().uuid().safeParse(storyId);
  if (!id.success) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc('story_viewers', { p_story: id.data });
  return ((data ?? []) as { user_id: string; name: string | null; photo_path: string | null; seen_at: string; reaction: string | null }[])
    .map((v) => ({ id: v.user_id, name: v.name ?? 'Membro da comunidade', photo: photoUrl(v.photo_path), seenAt: v.seen_at, reaction: isReaction(v.reaction) ? v.reaction : null }));
}

/**
 * Guarda um momento seu num Destaque (existente ou novo, pelo título). O momento continua com o mesmo "quem vê";
 * só deixa de sumir em 24 horas para quem abre o Destaque no seu perfil.
 */
export async function addToHighlight(storyId: string, highlightId: string | null, newTitle?: string): Promise<StoryResult & { highlight?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const sid = z.string().uuid().safeParse(storyId);
  if (!sid.success) return { message: 'Momento inválido.' };
  let hid = highlightId;
  if (!hid) {
    const title = String(newTitle ?? '').trim();
    if (title.length < 1 || title.length > 30) return { message: 'Dê um nome de até 30 letras ao destaque.' };
    const { data, error } = await supabase.from('story_highlights').insert({ owner_id: user.id, title, cover_story_id: sid.data }).select('id').single();
    if (error || !data) {
      if (error?.code === '54000') return { message: 'Você chegou ao limite de 20 destaques.' };
      if (error?.message.includes('carinho')) return { message: error.message };
      return { message: 'Não foi possível criar o destaque.' };
    }
    hid = data.id;
  } else if (!z.string().uuid().safeParse(hid).success) return { message: 'Destaque inválido.' };
  const { error } = await supabase.from('story_highlight_items').insert({ highlight_id: hid, story_id: sid.data });
  if (error && error.code !== '23505') {
    return { message: error.code === '54000' ? 'Este destaque já tem 100 momentos.' : 'Não foi possível guardar o momento.' };
  }
  revalidatePath('/', 'layout');
  return { ok: true, highlight: hid!, message: 'Guardado nos Destaques.' };
}

/** Tira um momento de um Destaque seu; o Destaque que fica vazio é apagado (o momento em si não é apagado). */
export async function removeFromHighlight(highlightId: string, storyId: string): Promise<StoryResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { login: true };
  const ids = z.tuple([z.string().uuid(), z.string().uuid()]).safeParse([highlightId, storyId]);
  if (!ids.success) return { message: 'Destaque inválido.' };
  await supabase.from('story_highlight_items').delete().eq('highlight_id', ids.data[0]).eq('story_id', ids.data[1]);
  const { count } = await supabase.from('story_highlight_items').select('story_id', { count: 'exact', head: true }).eq('highlight_id', ids.data[0]);
  if (!count) await supabase.from('story_highlights').delete().eq('id', ids.data[0]).eq('owner_id', user.id);
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Tirado do destaque.' };
}
