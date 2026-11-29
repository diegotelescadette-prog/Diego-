import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AgendaCard } from '@/components/AgendaCard';
import { getAgenda, getPastMeetings } from '@/lib/agenda';
import { getUser } from '@/lib/data';

export const metadata: Metadata = { title: 'Minha agenda' };
export const dynamic = 'force-dynamic';

/** Agenda unificada: serviços agendados (como cliente ou profissional), encontros (reuniões e visitas), entrevistas e eventos. */
export default async function Agenda({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const user = await getUser();
  if (!user) redirect('/entrar?next=%2Fagenda');
  const past = (await searchParams).ver === 'anteriores';
  const list = past ? await getPastMeetings() : await getAgenda(user.id, 40);
  const awaiting = past ? [] : list.filter((i) => i.awaiting);
  const rest = past ? list : list.filter((i) => !i.awaiting);
  const tab = (on: boolean) => `min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${on ? 'bg-brand-700 text-white' : 'bg-surface text-stone-700 ring-1 ring-line'}`;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-3xl text-stone-900">Minha agenda</h1>
        <Link href="/encontros/novo" className="btn-primary min-h-11 px-4" data-testid="new-meeting">Marcar encontro</Link>
      </div>
      <nav aria-label="Período" className="flex gap-2">
        <Link href="/agenda" className={tab(!past)} aria-current={!past ? 'page' : undefined}>Próximos</Link>
        <Link href="/agenda?ver=anteriores" className={tab(past)} aria-current={past ? 'page' : undefined} data-testid="agenda-past">Anteriores</Link>
      </nav>
      {awaiting.length > 0 && (
        <section aria-labelledby="ag-r" className="space-y-2" data-testid="agenda-awaiting">
          <h2 id="ag-r" className="text-xl text-stone-900">Precisa da sua resposta</h2>
          <ul className="space-y-2">{awaiting.map((it) => <li key={it.key}><AgendaCard item={it} testId="agenda-item" /></li>)}</ul>
        </section>
      )}
      {rest.length > 0 ? (
        <ul className="space-y-2" data-testid="agenda-list">
          {rest.map((it) => <li key={it.key}><AgendaCard item={it} testId="agenda-item" /></li>)}
        </ul>
      ) : awaiting.length === 0 && (
        <div className="card p-5 text-stone-700" data-testid="agenda-empty">
          {past
            ? <p>Nenhum encontro anterior por aqui.</p>
            : <p>Nada marcado por enquanto. Quando você agendar um serviço, marcar um encontro ou uma entrevista, ele aparece aqui com a data em destaque.</p>}
          {!past && <Link href="/servicos" className="btn-hoje mt-3 min-h-11 px-4">Ver serviços</Link>}
        </div>
      )}
      {!past && (
        <p className="flex flex-wrap gap-4 text-sm">
          <Link href="/eventos" className="font-semibold text-brand-700 hover:underline" data-testid="agenda-eventos">Palestras e eventos</Link>
          <Link href="/pedidos" className="font-semibold text-brand-700 hover:underline">Todos os pedidos de serviço</Link>
        </p>
      )}
    </div>
  );
}
