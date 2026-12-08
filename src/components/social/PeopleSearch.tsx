import Link from 'next/link';
import { Glyph } from '@/components/CategoryIcon';
import { NAV_ICONS } from '@/lib/nav';

/** Campo "Buscar pessoas pelo nome" (abre /pessoas). */
export function PeopleSearch({ q = '' }: { q?: string }) {
  return (
    <form action="/pessoas" method="get" role="search" className="flex gap-2" data-testid="busca-pessoas">
      <label htmlFor="rede-q" className="sr-only">Buscar pessoas e lojas pelo nome</label>
      <input id="rede-q" name="q" defaultValue={q} className="input" placeholder="Buscar pessoas e lojas pelo nome" autoComplete="off" enterKeyHint="search" />
      <button className="btn-primary min-h-11 px-4" type="submit" aria-label="Buscar"><Glyph d={NAV_ICONS.search} size={20} /></button>
    </form>
  );
}

/** Seguidores (N) e Seguindo (M), cada um abre a sua lista. */
export function FollowCounts({ followers, following }: { followers: number; following: number }) {
  const cls = 'card flex min-h-14 flex-1 flex-col items-center justify-center p-2 hover:border-brand-300';
  return (
    <div className="flex gap-2" data-testid="contagem-seguidores">
      <Link href="/rede/seguidores" className={cls} data-testid="link-meus-seguidores">
        <span className="text-xl font-bold text-stone-900">{followers}</span>
        <span className="text-sm text-stone-600">{followers === 1 ? 'Seguidor' : 'Seguidores'}</span>
      </Link>
      <Link href="/rede/seguidores?aba=seguindo" className={cls} data-testid="link-seguindo">
        <span className="text-xl font-bold text-stone-900">{following}</span>
        <span className="text-sm text-stone-600">Seguindo</span>
      </Link>
    </div>
  );
}
