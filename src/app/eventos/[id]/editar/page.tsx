import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { EventForm } from '@/components/events/EventForm';
import { getNeighborhoods, getPilotCity, getUser } from '@/lib/data';
import { getEvent } from '@/lib/events';
import { localDate } from '@/lib/interviews';
import { hourOf } from '@/lib/meetings-shared';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Corrigir evento' };
export const dynamic = 'force-dynamic';

export default async function EditarEvento({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/eventos/${id}/editar`)}`);
  const e = await getEvent(id);
  if (!e || !e.organizer || (e.status !== 'pendente' && e.status !== 'recusado')) notFound();
  const sb = await createClient();
  const [{ data: row }, city] = await Promise.all([sb.from('events').select('neighborhood_id').eq('id', id).single(), getPilotCity()]);
  const sd = localDate(e.starts_at), ed = localDate(e.ends_at);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href={`/eventos/${id}`} className="text-sm font-semibold text-brand-700 underline">Voltar ao evento</Link>
      <h1 className="text-3xl text-stone-900">Corrigir evento</h1>
      {e.review_note && <p className="rounded-xl bg-hoje-100 p-3 text-stone-900">Pedido da equipe: {e.review_note}</p>}
      <EventForm neighborhoods={await getNeighborhoods(city.id)} today={localDate(new Date().toISOString())} initial={{
        id, tipo: e.kind, titulo: e.title, sobre: e.about, palestrante: e.speaker ?? '', data: sd, inicio: hourOf(e.starts_at),
        fim_data: ed !== sd ? ed : '', fim: hourOf(e.ends_at), modo: e.mode, local: e.place ?? '', bairro: row?.neighborhood_id ? String(row.neighborhood_id) : '',
        link: e.online_url ?? '', vagas: String(e.capacity), preco: e.price_cents ? (e.price_cents / 100).toFixed(2).replace('.', ',') : '',
        certificado: e.certificate ? 'sim' : '',
      }} />
    </div>
  );
}
