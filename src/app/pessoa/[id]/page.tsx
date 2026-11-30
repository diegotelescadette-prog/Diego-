import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Avatar } from '@/components/Avatar';
import { PostCard } from '@/components/PostCard';
import { ConnectButtons } from '@/components/social/ConnectButtons';
import { getPilotCity, getUser } from '@/lib/data';
import { HighlightsBar } from '@/components/HighlightsBar';
import { getHighlights } from '@/lib/stories';
import { getPosts } from '@/lib/posts';
import { getMemberCard } from '@/lib/social';
import { generalMessage } from '@/lib/whatsapp';

export const metadata: Metadata = { title: 'Pessoa' };
export const dynamic = 'force-dynamic';

/** Página pública de uma pessoa: nome público, bairro, conexões, Conectar e Mensagem, e as publicações. Nada de telefone. */
export default async function Pessoa({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/pessoa/${id}`)}`);
  const card = await getMemberCard(id);
  if (!card) notFound();
  const [posts, city, highlights] = await Promise.all([card.state === 'bloqueado' ? Promise.resolve([]) : getPosts({ author: id, limit: 20 }), getPilotCity(),
    card.state === 'bloqueado' ? Promise.resolve([]) : getHighlights(id)]);
  const since = new Date(card.since).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Campo_Grande' });
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="person-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="person-msg">{sp.erro}</p>}
      <header className="card space-y-4 p-5" data-testid="person-card">
        <div className="flex items-center gap-4">
          <Avatar src={null} name={card.name} size={72} round />
          <div className="min-w-0">
            <h1 className="text-2xl text-stone-900">{card.name}</h1>
            <p className="text-stone-600">{card.neighborhood ? `${card.neighborhood} · ` : ''}no Próximo desde {since}</p>
            <p className="mt-1 text-sm text-stone-700" data-testid="person-connections">
              {card.connections === 1 ? '1 conexão' : `${card.connections} conexões`}
            </p>
            {(card.absences ?? 0) >= 2 && (
              <p className="mt-1 text-sm font-semibold text-stone-800" data-testid="person-absences">Faltou ou cancelou em cima da hora {card.absences} vezes nos últimos 6 meses</p>
            )}
          </div>
        </div>
        {card.provider_slug && <Link href={`/p/${card.provider_slug}`} className="btn-outline min-h-11 w-full px-4">Ver perfil profissional</Link>}
        {card.state === 'eu'
          ? <Link href="/conexoes" className="btn-outline min-h-11 w-full px-4">Minhas conexões</Link>
          : <ConnectButtons id={card.id} name={card.name} state={card.state} canMessage={card.can_message} back={`/pessoa/${card.id}`} />}
        {card.state !== 'eu' && card.state !== 'conectados' && !card.can_message && card.state !== 'bloqueado' && (
          <p className="text-sm text-stone-600">Mensagens ficam liberadas depois que vocês se conectam.</p>
        )}
      </header>
      <HighlightsBar ownerId={card.id} highlights={highlights} />
      {posts.length > 0 && (
        <section aria-labelledby="pp-t" className="space-y-3">
          <h2 id="pp-t" className="text-xl">Publicações</h2>
          {posts.map((p) => <PostCard key={p.id} post={p} viewerId={user.id} message={generalMessage(p.service ?? 'um serviço', city.name, false)} />)}
        </section>
      )}
    </div>
  );
}
