import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { EventCard } from '@/components/events/EventCard';
import { getUser } from '@/lib/data';
import { getEvents } from '@/lib/events';

export const metadata: Metadata = { title: 'Palestras e eventos' };
export const dynamic = 'force-dynamic';

/** Palestras, cursos, oficinas e encontros da comunidade, aprovados pela equipe. */
export default async function Eventos({ searchParams }: { searchParams: Promise<{ q?: string; semana?: string }> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect('/entrar?next=%2Feventos');
  const week = sp.semana === '1';
  const q = (sp.q ?? '').slice(0, 80);
  const list = await getEvents({ days: week ? 7 : undefined, q, limit: 50 });
  const tab = (on: boolean) => `min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${on ? 'bg-brand-700 text-white' : 'bg-surface text-stone-700 ring-1 ring-line'}`;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-3xl text-stone-900">Palestras e eventos</h1>
        <Link href="/eventos/novo" className="btn-outline min-h-11 px-4" data-testid="new-event">Criar evento</Link>
      </div>
      <form className="flex gap-2" role="search">
        {week && <input type="hidden" name="semana" value="1" />}
        <label htmlFor="ev-q" className="sr-only">Buscar evento</label>
        <input id="ev-q" name="q" defaultValue={q} className="input flex-1" placeholder="Buscar por tema" />
        <button className="btn-primary min-h-12 px-4">Buscar</button>
      </form>
      <nav aria-label="Período" className="flex gap-2">
        <Link href={q ? `/eventos?q=${encodeURIComponent(q)}` : '/eventos'} className={tab(!week)}>Próximos</Link>
        <Link href={`/eventos?semana=1${q ? `&q=${encodeURIComponent(q)}` : ''}`} className={tab(week)}>Esta semana</Link>
      </nav>
      {list.length ? (
        <ul className="space-y-2" data-testid="event-list">{list.map((e) => <li key={e.id}><EventCard e={e} /></li>)}</ul>
      ) : (
        <p className="card p-5 text-stone-700" data-testid="event-empty">{q ? 'Nenhum evento encontrado com esse tema.' : 'Nenhum evento marcado por enquanto.'}</p>
      )}
    </div>
  );
}
