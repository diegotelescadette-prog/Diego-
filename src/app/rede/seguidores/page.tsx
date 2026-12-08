import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getUser } from '@/lib/data';
import { getMyFollowers, getMyFollowing } from '@/lib/people';
import { FollowList, type FollowItem } from '@/components/social/FollowList';

export const metadata: Metadata = { title: 'Seguidores' };
export const dynamic = 'force-dynamic';

const fmt = (d: string) => new Date(d).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Campo_Grande' });
const VIA = { perfil: 'Segue o seu perfil', loja: 'Segue a sua loja', ambos: 'Segue o seu perfil e a sua loja' } as const;

/** Quem segue você (perfil profissional ou loja) e quem você segue, cada um com um campo para achar pelo nome. Só você vê. */
export default async function Seguidores({ searchParams }: { searchParams: Promise<{ aba?: string }> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect('/entrar?next=/rede/seguidores');
  const tab = sp.aba === 'seguindo' ? 'seguindo' : 'seguidores';
  const [followers, following] = await Promise.all([getMyFollowers(), getMyFollowing()]);

  const followerItems: FollowItem[] = followers.map((f) => ({
    key: f.id, href: `/pessoa/${f.id}`, name: f.name, photo: f.photo,
    lines: [[f.neighborhood, `desde ${fmt(f.since)}`].filter(Boolean).join(' · '), VIA[f.via]],
  }));
  const followingItems: FollowItem[] = following.map((f) => ({
    key: `${f.kind}-${f.id}`, href: f.href, name: f.name, photo: f.photo, round: f.kind !== 'loja',
    badge: f.kind === 'loja' ? 'Loja' : 'Profissional', lines: [`Seguindo desde ${fmt(f.since)}`],
  }));

  const tabCls = (on: boolean) => `-mb-px border-b-2 px-3 py-2 font-semibold ${on ? 'border-brand-600 text-stone-900' : 'border-transparent text-stone-600 hover:text-stone-900'}`;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header className="space-y-1">
        <Link href="/rede" className="text-sm font-semibold text-brand-700">‹ Sua rede</Link>
        <h1 className="text-3xl text-stone-900">Seguidores</h1>
        <p className="text-stone-600">Só você vê estas listas. Quer achar outra pessoa? <Link href="/pessoas" className="font-semibold text-brand-700 underline">Buscar pessoas</Link></p>
      </header>
      <nav aria-label="Listas" className="flex gap-2 border-b border-line">
        <Link href="/rede/seguidores" aria-current={tab === 'seguidores' ? 'page' : undefined} className={tabCls(tab === 'seguidores')} data-testid="aba-seguidores">
          Seguidores ({followers.length})
        </Link>
        <Link href="/rede/seguidores?aba=seguindo" aria-current={tab === 'seguindo' ? 'page' : undefined} className={tabCls(tab === 'seguindo')} data-testid="aba-seguindo">
          Seguindo ({following.length})
        </Link>
      </nav>
      {tab === 'seguidores' ? (
        <FollowList items={followerItems} label="Procurar entre seus seguidores" testid="seguidores" empty={
          <>Ainda ninguém segue você. As pessoas podem seguir o seu <Link href="/perfil/editar" className="font-semibold text-brand-700 underline">perfil profissional</Link> ou
            a sua <Link href="/minha-loja" className="font-semibold text-brand-700 underline">loja</Link>. Para pessoas que você conhece, use <Link href="/conexoes" className="font-semibold text-brand-700 underline">Conexões</Link>.</>
        } />
      ) : (
        <FollowList items={followingItems} label="Procurar entre quem você segue" testid="seguindo" empty={
          <>Você ainda não segue ninguém. Abra o perfil de um profissional ou de uma loja e toque em <strong>Seguir</strong>.</>
        } />
      )}
    </div>
  );
}
