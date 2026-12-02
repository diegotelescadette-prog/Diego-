'use server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { PRO_LIMITS } from '@/lib/public-profile-shared';
import { normalizeInstagram } from '@/lib/instagram';

export type ProState = { ok?: boolean; message?: string; errors?: Record<string, string> };

/** Salva o perfil profissional da própria pessoa (frase, sobre, "Aberto a trabalho" e o que do currículo aparece). */
export async function savePublicProfile(_: ProState, form: FormData): Promise<ProState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { message: 'Entre para editar seu perfil.' };
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const headline = text('headline').replace(/\s+/g, ' ');
  const about = text('about');
  const roles = [...new Set(text('work_roles').split(/[,;\n]/).map((r) => r.trim().replace(/\s+/g, ' ')).filter(Boolean))];
  const errors: Record<string, string> = {};
  const ig = normalizeInstagram(text('instagram'));
  if (ig.error) errors.instagram = ig.error;
  if (headline.length > PRO_LIMITS.headline) errors.headline = `Até ${PRO_LIMITS.headline} letras`;
  if (about.length > PRO_LIMITS.about) errors.about = `Até ${PRO_LIMITS.about} letras`;
  if (roles.length > PRO_LIMITS.roles) errors.work_roles = `Até ${PRO_LIMITS.roles} funções, separadas por vírgula`;
  else if (roles.some((r) => r.length > PRO_LIMITS.role)) errors.work_roles = `Cada função com até ${PRO_LIMITS.role} letras`;
  if (Object.keys(errors).length) return { errors, message: 'Confira os campos marcados.' };
  const row = {
    headline: headline || null, about: about || null, instagram: ig.value,
    open_to_work: form.get('open_to_work') === 'on', work_roles: roles,
    show_experience: form.get('show_experience') === 'on', show_education: form.get('show_education') === 'on', show_skills: form.get('show_skills') === 'on',
  };
  const { data: cur } = await supabase.from('public_profiles').select('user_id').eq('user_id', user.id).maybeSingle();
  const { error } = cur
    ? await supabase.from('public_profiles').update(row).eq('user_id', user.id)
    : await supabase.from('public_profiles').insert({ user_id: user.id, ...row });
  if (error) return { message: error.code === '23514' && /carinho/.test(error.message) ? error.message : 'Não foi possível salvar agora. Tente de novo.' };
  revalidatePath(`/pessoa/${user.id}`);
  return { ok: true, message: 'Perfil salvo.' };
}

/** Tira a capa do perfil. */
export async function removeCover(): Promise<{ ok: boolean }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false };
  const { data: cur } = await supabase.from('public_profiles').select('cover_path').eq('user_id', user.id).maybeSingle();
  if (!cur?.cover_path) return { ok: true };
  await supabase.from('public_profiles').update({ cover_path: null }).eq('user_id', user.id);
  await supabase.storage.from('profile-photos').remove([cur.cover_path]);
  return { ok: true };
}
