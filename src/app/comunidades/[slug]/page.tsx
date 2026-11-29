import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { membershipAction, moderateAction } from '../actions';
import { PostCard } from '@/components/PostCard';
import { getPilotCity, getUser } from '@/lib/data';
import { getPosts } from '@/lib/posts';
import { getCommunity, KIND_COMMUNITY } from '@/lib/social';
import { generalMessage } from '@/lib/whatsapp';

export const metadata: Metadata = { title: 'Comunidade' };
export const dynamic = 'force-dynamic';

/** Página da comunidade: quem participa, entrar ou sair, publicar só aqui, e a moderação do grupo. */
export default async function Comunidade({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/comunidades/${slug}`)}`);
  const c = await getCommunity(slug);
  if (!c) notFound();
  const [posts, city] = await Promise.all([c.visible ? getPosts({ community: c.id, limit: 30 }) : Promise.resolve([]), getPilotCity()]);
  const member = c.my_status === 'ativo';
  const hidden = <><input type="hidden" name="comunidade" value={c.id} /><input type="hidden" name="slug" value={c.slug} /></>;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/comunidades" className="text-sm font-semibold text-brand-700 underline">Todas as comunidades</Link>
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="community-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="community-msg">{sp.erro}</p>}
      <header className="card space-y-3 p-5" data-testid="community-header">
        <p className="soft-tag mod-comunidade w-fit text-xs">{KIND_COMMUNITY[c.kind]}{c.open ? ' aberto' : ' fechado'}</p>
        <h1 className="text-3xl text-stone-900">{c.name}</h1>
        {c.about && <p className="text-stone-700">{c.about}</p>}
        <p className="text-sm text-stone-600" data-testid="community-members">
          {c.members === 1 ? '1 participante' : `${c.members} participantes`}
          {c.moderators.length > 0 && ` · moderação: ${c.moderators.join(', ')}`}
        </p>
        <div className="flex flex-wrap gap-2">
          {member && <Link href={`/publicar?tipo=dia_a_dia&comunidade=${c.slug}`} className="btn-primary min-h-11 px-4" data-testid="community-post">Publicar aqui</Link>}
          <form action={membershipAction}>{hidden}
            {!c.my_status && <button name="op" value="entrar" className="btn-primary min-h-11 px-4" data-testid="community-join">{c.open ? 'Participar' : 'Pedir para participar'}</button>}
            {c.my_status === 'pendente' && <button name="op" value="cancelar" className="btn-outline min-h-11 px-4" data-testid="community-cancel">Pedido enviado · cancelar</button>}
            {member && <button name="op" value="sair" className="btn-ghost min-h-11 px-3" data-testid="community-leave">Sair</button>}
          </form>
        </div>
      </header>

      {c.can_moderate && (c.pending ?? []).length > 0 && (
        <section aria-labelledby="pd-t" className="space-y-2">
          <h2 id="pd-t" className="text-xl">Pedidos para entrar</h2>
          <ul className="space-y-2">
            {(c.pending ?? []).map((p) => (
              <li key={p.user_id} className="card flex flex-wrap items-center justify-between gap-3 p-4" data-testid="community-pending">
                <Link href={`/pessoa/${p.user_id}`} className="font-bold hover:underline">{p.name}</Link>
                <form action={moderateAction} className="flex gap-2">{hidden}<input type="hidden" name="pessoa" value={p.user_id} />
                  <button name="op" value="aprovar" className="btn-primary min-h-11 px-4">Aprovar</button>
                  <button name="op" value="recusar" className="btn-ghost min-h-11 px-3">Recusar</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!c.visible ? (
        <p className="card p-5" data-testid="community-closed">Este grupo é fechado. As publicações aparecem para quem participa.</p>
      ) : posts.length === 0 ? (
        <p className="card p-5" data-testid="community-empty">{member ? 'Ainda não há publicações aqui. Que tal começar?' : 'Ainda não há publicações aqui. Participe para publicar.'}</p>
      ) : (
        <section aria-label="Publicações da comunidade" className="space-y-3" data-testid="community-feed">
          {posts.map((p) => (
            <div key={p.id} className="space-y-1">
              <PostCard post={p} viewerId={user.id} message={generalMessage(p.service ?? 'um serviço', city.name, false)} />
              {c.can_moderate && p.author.id !== user.id && (
                <form action={moderateAction} className="px-1">{hidden}<input type="hidden" name="post" value={p.id} />
                  <button className="btn-ghost min-h-9 px-2 text-sm text-red-800" data-testid="community-hide-post">Ocultar do grupo</button>
                </form>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
