import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getUser } from '@/lib/data';
import { searchPeople, searchShops } from '@/lib/people';
import { PersonRow } from '@/components/social/PersonRow';

export const metadata: Metadata = { title: 'Buscar pessoas' };
export const dynamic = 'force-dynamic';

const STATE: Record<string, string> = { conectados: 'Conexão', enviada: 'Pedido enviado', recebida: 'Quer se conectar com você' };

/** Busca de pessoas e lojas pelo nome. Mostra só o que já é público no perfil: nada de telefone, e-mail ou nome completo. */
export default async function Pessoas({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const sp = await searchParams;
  const q = (sp.q ?? '').trim().slice(0, 80);
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(q ? `/pessoas?q=${q}` : '/pessoas')}`);
  const [people, shops] = q.length >= 2 ? await Promise.all([searchPeople(q, 30), searchShops(q, 10)]) : [[], []];
  const total = people.length + shops.length;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header className="space-y-1">
        <h1 className="text-3xl text-stone-900">Buscar pessoas</h1>
        <p className="text-stone-600">Ache vizinhos, amigos, profissionais e lojas pelo nome.</p>
      </header>
      <form action="/pessoas" method="get" role="search" className="flex flex-col gap-2 sm:flex-row" data-testid="pessoas-form">
        <label htmlFor="pq" className="sr-only">Nome da pessoa ou da loja</label>
        <input id="pq" name="q" defaultValue={q} className="input" placeholder="Nome da pessoa ou da loja" autoComplete="off" enterKeyHint="search" autoFocus={!q} />
        <button className="btn-primary" type="submit">Buscar</button>
      </form>
      <p className="text-sm text-stone-600">
        <Link href="/rede/seguidores" className="font-semibold text-brand-700 underline" data-testid="link-seguidores">Ver seus seguidores e quem você segue</Link>
      </p>

      {q.length === 1 && <p className="card p-4 text-stone-700">Digite pelo menos 2 letras.</p>}
      {q.length >= 2 && (
        <p className="font-semibold text-stone-800" data-testid="pessoas-total">
          {total === 0 ? `Ninguém encontrado com “${q}”.` : total === 1 ? '1 resultado' : `${total} resultados`}
        </p>
      )}
      {q.length >= 2 && total === 0 && (
        <div className="card p-4 text-stone-700" data-testid="pessoas-vazio">
          Confira se o nome está escrito como a pessoa usa no Ágape, ou tente só o primeiro nome.
          Procurando um serviço? <Link href={`/buscar?q=${encodeURIComponent(q)}`} className="font-semibold text-brand-700 underline">Buscar profissionais por serviço</Link>
        </div>
      )}

      {people.length > 0 && (
        <section aria-labelledby="pp-t" className="space-y-2">
          <h2 id="pp-t" className="text-xl text-stone-900">Pessoas</h2>
          <ul className="grid gap-2 sm:grid-cols-2" data-testid="pessoas-lista">
            {people.map((p) => (
              <li key={p.id} className="min-w-0">
                <PersonRow href={`/pessoa/${p.id}`} name={p.name} photo={p.photo} badge={p.providerSlug ? 'Profissional verificado' : null}
                  lines={[p.headline, [p.neighborhood, STATE[p.state]].filter(Boolean).join(' · ')]} testid="pessoa-item" />
              </li>
            ))}
          </ul>
        </section>
      )}
      {shops.length > 0 && (
        <section aria-labelledby="lj-t" className="space-y-2">
          <h2 id="lj-t" className="text-xl text-stone-900">Lojas</h2>
          <ul className="grid gap-2 sm:grid-cols-2" data-testid="lojas-lista">
            {shops.map((s) => (
              <li key={s.id} className="min-w-0"><PersonRow href={`/comercio/loja/${s.slug}`} name={s.name} photo={s.logo} roundPhoto={false} badge="Loja" lines={[s.neighborhood]} testid="loja-item" /></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
