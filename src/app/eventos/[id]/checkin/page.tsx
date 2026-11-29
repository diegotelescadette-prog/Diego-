import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { checkinAction } from '../../actions';
import { getUser } from '@/lib/data';
import { getAttendees, getEvent } from '@/lib/events';
import { normalizeTicket, ticketLabel } from '@/lib/events-shared';
import { hourOf, meetingWhen } from '@/lib/meetings-shared';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Check-in do evento' };
export const dynamic = 'force-dynamic';

/** Check-in do organizador: o QR do ingresso abre esta tela com o código; também dá para digitar. Lista de inscritos. */
export default async function Checkin({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ codigo?: string; ok?: string; erro?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/eventos/${id}/checkin${sp.codigo ? `?codigo=${sp.codigo}` : ''}`)}`);
  const e = await getEvent(id);
  if (!e) notFound();
  if (!e.organizer) {
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <h1 className="text-2xl text-stone-900">Check-in</h1>
        <p className="card p-5 text-stone-700" data-testid="checkin-denied">Só quem organiza o evento faz o check-in. Se este é o seu ingresso, mostre o QR na entrada.</p>
        <Link href={`/eventos/${id}`} className="btn-outline min-h-11 px-4">Ver o evento</Link>
      </div>
    );
  }
  const code = sp.codigo ? normalizeTicket(sp.codigo).slice(0, 8) : '';
  const sb = await createClient();
  const [list, look] = await Promise.all([
    getAttendees(id),
    code ? sb.rpc('ticket_lookup', { p_event: id, p_code: code }) : Promise.resolve({ data: null }),
  ]);
  const t = look.data as { name: string; code: string; status: string; checked_in_at: string | null } | null;
  const inside = list.filter((a) => a.checked_in_at).length;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href={`/eventos/${id}`} className="text-sm font-semibold text-brand-700 underline">Voltar ao evento</Link>
      <h1 className="text-2xl text-stone-900">Check-in: {e.title}</h1>
      <p className="text-stone-700">{meetingWhen(e.starts_at, e.ends_at)}</p>
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-lg font-bold text-stone-900" data-testid="checkin-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="checkin-msg">{sp.erro}</p>}

      {code && (t ? (
        <div className="card space-y-3 p-5" data-testid="checkin-ticket">
          <p className="text-lg text-stone-900"><strong>{t.name}</strong> · ingresso {ticketLabel(t.code)}</p>
          {t.status !== 'inscrito'
            ? <p className="text-red-900">Esta inscrição foi cancelada.</p>
            : t.checked_in_at
              ? <p className="text-stone-700">Já entrou às {hourOf(t.checked_in_at)}.</p>
              : (
                <form action={checkinAction}><input type="hidden" name="evento" value={id} /><input type="hidden" name="codigo" value={t.code} />
                  <button className="btn-primary min-h-12 w-full px-4" data-testid="checkin-confirm">Confirmar entrada</button>
                </form>
              )}
        </div>
      ) : <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="checkin-unknown">Ingresso não encontrado para este evento.</p>)}

      <form action={checkinAction} className="card flex flex-wrap items-end gap-2 p-4">
        <input type="hidden" name="evento" value={id} />
        <div className="flex-1">
          <label htmlFor="ck-code" className="label">Código do ingresso</label>
          <input id="ck-code" name="codigo" required minLength={8} maxLength={9} autoCapitalize="characters" autoComplete="off" className="input font-mono uppercase" placeholder="ABCD-EFGH" />
        </div>
        <button className="btn-primary min-h-12 px-4" data-testid="checkin-code-submit">Confirmar</button>
      </form>

      <section aria-labelledby="ins-t" className="space-y-2">
        <h2 id="ins-t" className="text-xl text-stone-900">Inscritos ({inside} de {list.length} já entraram)</h2>
        {list.length === 0 ? <p className="card p-4 text-stone-700">Ninguém se inscreveu ainda.</p> : (
          <ul className="space-y-1" data-testid="attendees">
            {list.map((a) => (
              <li key={a.user_id} className="card flex items-center justify-between gap-2 p-3" data-testid="attendee">
                <span>{a.name}</span>
                <span className="text-sm text-stone-600">{a.checked_in_at ? `Entrou às ${hourOf(a.checked_in_at)}` : 'Ainda não chegou'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
