import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getUser, photoUrl } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { ProForm } from './ProForm';

export const metadata: Metadata = { title: 'Editar perfil' };
export const dynamic = 'force-dynamic';

/** Editar o perfil profissional: capa, frase, sobre, "Aberto a trabalho" e o que do currículo aparece. */
export default async function EditarPerfil() {
  const user = await getUser();
  if (!user) redirect('/entrar?next=/perfil/editar');
  const sb = await createClient();
  const [{ data: pp }, { data: r }] = await Promise.all([
    sb.from('public_profiles').select('*').eq('user_id', user.id).maybeSingle(),
    sb.from('resumes').select('headline, summary, experiences, education, certifications, skills').eq('user_id', user.id).maybeSingle(),
  ]);
  const initial = {
    // Sem perfil ainda: começa com o cargo e o resumo do currículo, para não digitar de novo.
    headline: pp ? pp.headline ?? '' : r?.headline ?? '', about: pp ? pp.about ?? '' : r?.summary ?? '',
    cover: photoUrl(pp?.cover_path), instagram: pp?.instagram ?? '', openToWork: pp?.open_to_work ?? false, workRoles: pp?.work_roles ?? [],
    showExperience: pp?.show_experience ?? false, showEducation: pp?.show_education ?? false, showSkills: pp?.show_skills ?? false,
  };
  const resume = {
    exists: !!r, experiences: (r?.experiences ?? []).length,
    education: (r?.education ?? []).length + (r?.certifications ?? []).length, skills: (r?.skills ?? []).length,
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header className="space-y-1">
        <Link href={`/pessoa/${user.id}`} className="text-sm font-semibold text-brand-700 underline">Ver meu perfil</Link>
        <h1 className="text-3xl text-stone-900">Editar perfil</h1>
        <p className="text-stone-600">Seu perfil profissional: quem você é, o que faz e o trabalho que procura.</p>
      </header>
      <ProForm initial={initial} resume={resume} profileHref={`/pessoa/${user.id}`} />
    </div>
  );
}
