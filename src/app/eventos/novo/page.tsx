import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { EventForm } from '@/components/events/EventForm';
import { getNeighborhoods, getPilotCity, getUser } from '@/lib/data';
import { localDate } from '@/lib/interviews';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Criar evento' };
export const dynamic = 'force-dynamic';

/** Só organizadores verificados criam eventos; a equipe aprova antes de ir ao ar. */
export default async function NovoEvento() {
  const user = await getUser();
  if (!user) redirect('/entrar?next=%2Feventos%2Fnovo');
  const sb = await createClient();
  const [{ data: verified }, city] = await Promise.all([sb.rpc('shop_verified', { p_owner: user.id }), getPilotCity()]);
  const neighborhoods = verified ? await getNeighborhoods(city.id) : [];
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/eventos" className="text-sm font-semibold text-brand-700 underline">Palestras e eventos</Link>
      <h1 className="text-3xl text-stone-900">Criar evento</h1>
      {verified ? (
        <EventForm neighborhoods={neighborhoods} today={localDate(new Date().toISOString())} />
      ) : (
        <div className="card space-y-3 p-5" data-testid="event-not-verified">
          <p className="text-stone-800">Para criar palestras e eventos no Próximo, primeiro confirmamos quem organiza. Assim quem se inscreve sabe com quem está lidando.</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/vagas/verificacao" className="btn-primary min-h-11 px-4">Conferir CNPJ ou CPF</Link>
            <Link href="/painel/verificacao" className="btn-outline min-h-11 px-4">Sou prestador: verificar identidade</Link>
          </div>
        </div>
      )}
    </div>
  );
}
