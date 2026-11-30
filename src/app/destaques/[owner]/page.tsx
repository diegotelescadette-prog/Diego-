import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { StoryViewer } from '@/app/momentos/[autor]/StoryViewer';
import { getUser, photoUrl } from '@/lib/data';
import { getHighlights } from '@/lib/stories';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Destaques', robots: { index: false } };
export const dynamic = 'force-dynamic';

/** Um Destaque do perfil: os momentos guardados, no mesmo visualizador dos Momentos. Ao terminar, volta ao perfil. */
export default async function Destaque({ params, searchParams }: { params: Promise<{ owner: string }>; searchParams: Promise<{ d?: string }> }) {
  const [{ owner }, sp] = await Promise.all([params, searchParams]);
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/destaques/${owner}${sp.d ? `?d=${sp.d}` : ''}`)}`);
  const ok = z.string().uuid().safeParse(owner).success;
  const list = ok ? await getHighlights(owner) : [];
  const h = list.find((x) => x.id === sp.d) ?? null;
  const supabase = await createClient();
  const [{ data: name }, { data: prof }, { data: pics }] = ok && h
    ? await Promise.all([
        supabase.rpc('public_name', { p_user: owner }),
        supabase.from('provider_profiles').select('slug').eq('id', owner).eq('status', 'published').maybeSingle(),
        supabase.rpc('public_photos', { p_ids: [owner] }),
      ])
    : [{ data: null }, { data: null }, { data: null }];
  const profile = prof?.slug ? `/p/${prof.slug}` : `/pessoa/${owner}`;
  if (!h) {
    return (
      <div className="mx-auto max-w-xl post p-6 text-center" data-testid="highlight-unavailable">
        <h1 className="text-2xl font-extrabold">Destaque indisponível</h1>
        <p className="mt-2 text-stone-700">Ele foi apagado ou não está visível para você.</p>
        <Link href={ok ? profile : '/'} className="btn-primary mt-4">Voltar</Link>
      </div>
    );
  }
  const photo = ((pics ?? []) as { photo_path: string | null }[])[0]?.photo_path ?? null;
  return (
    <StoryViewer
      group={{ authorId: owner, name: String(name ?? 'Membro da comunidade'), slug: prof?.slug ?? null, avatar: photoUrl(photo), mine: owner === user.id, allSeen: true, latest: h.items[h.items.length - 1].createdAt, items: h.items }}
      views={{}} start={0} nextHref={profile} loggedIn highlight={{ id: h.id, title: h.title }} />
  );
}
