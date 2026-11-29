import Link from 'next/link';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { dayBox } from '@/lib/booking-shared';
import type { EventRow } from '@/lib/events';
import { EVENT_KIND_LABEL, priceLabel, spotsLabel } from '@/lib/events-shared';
import { localDate } from '@/lib/interviews';
import { hourOf } from '@/lib/meetings-shared';

export function EventCard({ e }: { e: EventRow }) {
  const d = dayBox(localDate(e.starts_at));
  return (
    <Link href={`/eventos/${e.id}`} className="card flex gap-4 p-4 hover:border-brand-300" data-testid="event-card">
      <span className="date-box" aria-hidden="true"><small>{d.weekday}</small><strong>{d.day}</strong><small>{d.month}</small></span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap gap-1">
          <span className="soft-tag mod-eventos text-xs">{EVENT_KIND_LABEL[e.kind]}</span>
          <span className="soft-tag text-xs">{priceLabel(e.price_cents)}</span>
          {e.certificate && <span className="soft-tag text-xs">Com certificado</span>}
        </span>
        <span className="block font-bold text-stone-900">{e.title}</span>
        <span className="block text-sm text-stone-600">{hourOf(e.starts_at)} · {e.mode === 'online' ? 'Online' : e.neighborhood ?? e.place}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-stone-700">{e.organizer_name}{e.organizer_verified && <VerifiedBadge />}</span>
        <span className="block text-sm font-semibold text-stone-700">{e.registered ? 'Você está inscrito' : spotsLabel(e.capacity, e.taken)}</span>
      </span>
    </Link>
  );
}
