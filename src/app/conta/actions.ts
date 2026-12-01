'use server';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export type DelState = { message?: string } | undefined;

/** Exclusão da conta e dos dados (perfil, dados privados, fotos, publicações, comentários, favoritos, vagas, candidaturas e currículos). */
export async function deleteAccount(_: DelState, form: FormData): Promise<DelState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/entrar');
  if (String(form.get('confirm') ?? '').trim().toUpperCase() !== 'EXCLUIR') return { message: 'Digite EXCLUIR para confirmar.' };
  const admin = createAdminClient();
  const [{ data: photos }, { data: prof }, { data: member }, { data: pub }] = await Promise.all([
    admin.from('provider_work_photos').select('path').eq('provider_id', user.id),
    admin.from('provider_profiles').select('photo_path').eq('id', user.id).maybeSingle(),
    admin.from('member_names').select('photo_path').eq('user_id', user.id).maybeSingle(),
    admin.from('public_profiles').select('cover_path').eq('user_id', user.id).maybeSingle(),
  ]);
  const paths = [...(photos ?? []).map((p) => p.path), ...(prof?.photo_path ? [prof.photo_path] : []), ...(member?.photo_path ? [member.photo_path] : []),
    ...(pub?.cover_path ? [pub.cover_path] : [])];
  if (paths.length) await admin.storage.from('profile-photos').remove(paths);
  // Currículos: os que a pessoa enviou e os recebidos nas vagas que ela publicou.
  const [{ data: sent }, { data: myJobs }, { data: bank }] = await Promise.all([
    admin.from('job_applications').select('resume_path').eq('applicant_id', user.id),
    admin.from('jobs').select('id').eq('poster_id', user.id),
    admin.from('talent_profiles').select('resume_path').eq('user_id', user.id),
  ]);
  const jobIds = (myJobs ?? []).map((j) => j.id);
  const { data: received } = jobIds.length
    ? await admin.from('job_applications').select('resume_path').in('job_id', jobIds)
    : { data: [] as { resume_path: string }[] };
  const resumes = [...(sent ?? []), ...(received ?? []), ...(bank ?? [])].map((a) => a.resume_path);
  for (let i = 0; i < resumes.length; i += 100) await admin.storage.from('curriculos').remove(resumes.slice(i, i + 100));
  // Fotos e vídeos das publicações (as linhas, comentários e "Útil" saem em cascata).
  const { data: media } = await admin.from('post_media').select('path, posts!inner(author_id)').eq('posts.author_id', user.id);
  const mediaPaths = (media ?? []).map((m) => m.path);
  for (let i = 0; i < mediaPaths.length; i += 100) await admin.storage.from('post-media').remove(mediaPaths.slice(i, i + 100));
  // Fotos de produtos, logo e capa da loja: tudo fica na pasta da conta no bucket product-media.
  const { data: shopFiles } = await admin.storage.from('product-media').list(user.id, { limit: 1000 });
  const shopPaths = (shopFiles ?? []).map((f) => `${user.id}/${f.name}`);
  for (let i = 0; i < shopPaths.length; i += 100) await admin.storage.from('product-media').remove(shopPaths.slice(i, i + 100));
  const { error } = await admin.auth.admin.deleteUser(user.id); // cascata remove perfil, dados privados, favoritos, vagas e candidaturas
  if (error) return { message: 'Não foi possível excluir agora. Tente novamente.' };
  await supabase.auth.signOut();
  redirect('/?conta=excluida');
}

/** Liga ou desliga o versículo do dia (Início, sino e celular). */
/** Liga ou desliga o aviso semanal "Novidades do seu bairro" (V5, Fase 5). */
export async function setHoodDigestPref(form: FormData) {
  const supabase = await createClient();
  await supabase.rpc('set_hood_digest_pref', { p_on: form.get('on') === '1' });
  redirect('/conta?avisos=1#avisos');
}

export async function setVersePref(form: FormData) {
  const supabase = await createClient();
  await supabase.rpc('set_verse_pref', { p_on: form.get('on') === '1' });
  redirect('/conta?avisos=1#avisos');
}

/** Guarda (ou tira) o aparelho que aceitou receber notificações. */
export async function savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string } | null, endpoint?: string): Promise<{ ok: boolean }> {
  const supabase = await createClient();
  if (!sub) {
    if (endpoint) await supabase.rpc('remove_push_subscription', { p_endpoint: String(endpoint).slice(0, 1000) });
    return { ok: true };
  }
  if (!/^https:\/\//.test(sub.endpoint) || sub.endpoint.length > 1000 || sub.p256dh.length > 200 || sub.auth.length > 100) return { ok: false };
  const { error } = await supabase.rpc('save_push_subscription', { p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth });
  return { ok: !error };
}

/** Desfaz o "mostrar menos" de um autor, ou volta a mostrar todas as publicações ocultadas (V5, Fase 5). */
export async function undoFeedHide(form: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/entrar?next=/conta');
  const id = Number(form.get('id'));
  if (form.get('op') === 'publicacoes') await supabase.from('feed_hides').delete().eq('user_id', user.id).not('post_id', 'is', null);
  else if (Number.isInteger(id) && id > 0) await supabase.from('feed_hides').delete().eq('user_id', user.id).eq('id', id);
  redirect('/conta?feed=1#feed');
}
