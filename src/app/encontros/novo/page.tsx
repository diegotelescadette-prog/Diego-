import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MeetingForm } from '@/components/meetings/MeetingForm';
import { getUser } from '@/lib/data';
import { localDate } from '@/lib/interviews';
import { getMeetingPeople, getMeetingPlaces } from '@/lib/meetings';
import { getMemberCard } from '@/lib/social';

export const metadata: Metadata = { title: 'Marcar encontro' };
export const dynamic = 'force-dynamic';

/** Marcar encontro com uma pessoa com quem já existe ligação no app (conexão, conversa, pedido ou interesse aceito). */
export default async function NovoEncontro({ searchParams }: { searchParams: Promise<{ com?: string }> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/encontros/novo${sp.com ? `?com=${sp.com}` : ''}`)}`);
  const [card, people, places] = await Promise.all([sp.com ? getMemberCard(sp.com) : Promise.resolve(null), getMeetingPeople(), getMeetingPlaces()]);
  const fixed = card && card.can_message ? { id: card.id, name: card.name } : null;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/agenda" className="text-sm font-semibold text-brand-700 underline">Minha agenda</Link>
      <h1 className="text-3xl text-stone-900">Marcar encontro</h1>
      {sp.com && !fixed && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="meeting-error">Você só pode marcar encontro com quem já conversa com você no Próximo.</p>}
      {fixed || people.length ? (
        <MeetingForm people={people} fixed={fixed} places={places} today={localDate(new Date().toISOString())} />
      ) : (
        <div className="card space-y-3 p-5" data-testid="meeting-no-people">
          <p className="text-stone-700">Para marcar um encontro, primeiro se conecte com a pessoa ou converse com ela pelo Próximo.</p>
          <Link href="/conexoes" className="btn-outline min-h-11 px-4">Minhas conexões</Link>
        </div>
      )}
    </div>
  );
}
