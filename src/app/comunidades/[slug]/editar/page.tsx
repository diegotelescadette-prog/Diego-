import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { CommunityEditForm } from '@/components/social/CommunityEditForm';
import { getUser, photoUrl } from '@/lib/data';
import { getCommunity } from '@/lib/social';

export const metadata: Metadata = { title: 'Editar grupo', robots: { index: false } };
export const dynamic = 'force-dynamic';

/** Só quem administra: foto, capa, apresentação, regras e (nos grupos) aberto ou fechado. */
export default async function EditarComunidade({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/comunidades/${slug}/editar`)}`);
  const c = await getCommunity(slug);
  if (!c) notFound();
  if (!c.can_admin) {
    return <p className="mx-auto max-w-xl card p-6" data-testid="community-edit-denied">Só quem administra o grupo pode editar.</p>;
  }
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href={`/comunidades/${c.slug}`} className="text-sm font-semibold text-brand-700 underline">Voltar ao grupo</Link>
      <h1 className="text-2xl text-stone-900">Editar {c.name}</h1>
      <CommunityEditForm id={c.id} slug={c.slug} about={c.about ?? ''} rules={c.rules ?? ''} open={c.open}
        canClose={c.kind !== 'bairro' && c.kind !== 'profissao'} photo={photoUrl(c.photo_path)} cover={photoUrl(c.cover_path)} />
    </div>
  );
}
