import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { eventAction } from '../actions';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { dayBox } from '@/lib/booking-shared';
import { getUser } from '@/lib/data';
import { getEvent, ticketQr } from '@/lib/events';
import { EVENT_KIND_LABEL, EVENT_STATUS_LABEL, priceLabel, REPORT_REASONS, spotsLabel, ticketLabel } from '@/lib/events-shared';
import { localDate } from '@/lib/interviews';
import { meetingWhen } from '@/lib/meetings-shared';
import { siteUrl } from '@/lib/site';

export const metadata: Metadata = { title: 'Evento' };
export const dynamic = 'force-dynamic';

/** Página do evento: detalhes, inscrição em um toque, ingresso com QR, avaliação e certificado. Ferramentas do organizador. */
export default async function Evento({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/eventos/${id}`)}`);
  const e = await getEvent(id);
  if (!e) notFound();
  const d = dayBox(localDate(e.starts_at));
  const reg = e.registration?.status === 'inscrito' ? e.registration : null;
  const left = e.capacity - e.taken;
  const live = e.status === 'publicado' && !e.ended;
  const hidden = <input type="hidden" name="evento" value={e.id} />;
  const base = await siteUrl();
  const qr = reg?.code ? await ticketQr(`${base}/eventos/${e.id}/checkin?codigo=${reg.code}`) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/eventos" className="text-sm font-semibold text-brand-700 underline">Palestras e eventos</Link>
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="event-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="event-msg">{sp.erro}</p>}

      <header className="card space-y-4 p-5" data-testid="event-header">
        <div className="flex flex-wrap items-center gap-2">
          <span className="soft-tag mod-eventos text-xs">{EVENT_KIND_LABEL[e.kind]}</span>
          <span className="soft-tag text-xs">{priceLabel(e.price_cents)}</span>
          {e.certificate && <span className="soft-tag text-xs">Com certificado</span>}
          {(e.organizer || e.status !== 'publicado') && <span className={`st-tag ${e.status === 'publicado' ? 'st-concluido' : e.status === 'pendente' ? 'st-solicitado' : 'st-cancelado'}`} data-testid="event-status">{EVENT_STATUS_LABEL[e.status]}</span>}
        </div>
        <div className="flex items-center gap-4">
          <span className="date-box" aria-hidden="true"><small>{d.weekday}</small><strong>{d.day}</strong><small>{d.month}</small></span>
          <div className="min-w-0">
            <h1 className="text-2xl text-stone-900">{e.title}</h1>
            <p className="text-stone-700">{meetingWhen(e.starts_at, e.ends_at)}</p>
          </div>
        </div>
        <p className="text-stone-800">{e.mode === 'online' ? 'Online' : `${e.place}${e.neighborhood ? ` · ${e.neighborhood}` : ''}`}</p>
        {e.speaker && <p className="text-stone-700">Com {e.speaker}</p>}
        <p className="flex flex-wrap items-center gap-2 text-stone-700">Organização: <Link href={`/pessoa/${e.organizer_id}`} className="font-bold text-stone-900 hover:underline">{e.organizer_name}</Link>{e.organizer_verified && <VerifiedBadge />}</p>
        <p className="whitespace-pre-wrap text-stone-800">{e.about}</p>
        {e.status === 'cancelado' && <p className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="event-cancelled">Evento cancelado{e.cancel_reason ? `: ${e.cancel_reason}` : '.'}</p>}
        {e.rating_count > 0 && <p className="text-sm text-stone-700" data-testid="event-rating">Nota {e.rating_avg?.toLocaleString('pt-BR')} de 5 ({e.rating_count} {e.rating_count === 1 ? 'avaliação' : 'avaliações'})</p>}
        {live && !e.organizer && <p className="text-sm font-semibold text-stone-700" data-testid="event-spots">{spotsLabel(e.capacity, e.taken)}</p>}
        {live && !e.organizer && !reg && left > 0 && (
          <form action={eventAction}>{hidden}<button name="op" value="inscrever" className="btn-primary min-h-12 w-full px-4" data-testid="event-register">Quero participar</button></form>
        )}
        {e.price_cents > 0 && live && !e.organizer && <p className="text-sm text-stone-600">O pagamento é combinado com a organização. Nunca pague por Pix para garantir vaga sem conferir quem organiza.</p>}
      </header>

      {reg && reg.code && qr && (
        <section id="ingresso" aria-labelledby="ing-t" className="card space-y-3 p-5 text-center" data-testid="event-ticket">
          <h2 id="ing-t" className="text-xl text-stone-900">Seu ingresso</h2>
          {reg.checked_in_at
            ? <p className="font-semibold text-brand-800" data-testid="ticket-checked">Entrada confirmada. Bom evento!</p>
            : <p className="text-stone-700">Mostre este QR na entrada.</p>}
          <div className="mx-auto w-56 rounded-2xl bg-white p-3" aria-label={`QR do ingresso ${ticketLabel(reg.code)}`} role="img" dangerouslySetInnerHTML={{ __html: qr }} />
          <p className="font-mono text-2xl font-bold tracking-widest text-stone-900" data-testid="ticket-code">{ticketLabel(reg.code)}</p>
          {e.online_url && <a href={e.online_url} target="_blank" rel="noopener noreferrer" className="btn-outline min-h-11 px-4" data-testid="event-online">Abrir a transmissão</a>}
          {!e.started && !reg.checked_in_at && (
            <form action={eventAction}>{hidden}<button name="op" value="desistir" className="btn-ghost min-h-11 px-3" data-testid="event-unregister">Não vou mais</button></form>
          )}
        </section>
      )}

      {e.certificate_ready && (
        <a href={`/api/eventos/${e.id}/certificado`} className="btn-primary min-h-12 w-full px-4" data-testid="event-certificate">Baixar certificado de participação (PDF)</a>
      )}

      {e.can_rate && (
        <form action={eventAction} className="card space-y-3 p-5" data-testid="event-rate">{hidden}<input type="hidden" name="op" value="avaliar" />
          <fieldset>
            <legend className="font-bold text-stone-900">Como foi o evento?</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="flex min-h-11 items-center gap-1 rounded-full px-3 ring-1 ring-line"><input type="radio" name="nota" value={n} required className="h-5 w-5" /> {n}</label>
              ))}
            </div>
          </fieldset>
          <label htmlFor="ev-com" className="label">Comentário (opcional)</label>
          <textarea id="ev-com" name="comentario" rows={2} maxLength={500} className="input" />
          <button className="btn-primary min-h-11 px-4">Enviar avaliação</button>
        </form>
      )}
      {e.registration?.rating && <p className="text-sm text-stone-700">Você deu nota {e.registration.rating} de 5.</p>}

      {e.organizer && (
        <section aria-labelledby="org-t" className="card space-y-3 p-5" data-testid="event-organizer">
          <h2 id="org-t" className="text-xl text-stone-900">Para quem organiza</h2>
          {e.status === 'recusado' && e.review_note && <p className="rounded-xl bg-hoje-100 p-3 text-stone-900" data-testid="event-review-note">A equipe pediu: {e.review_note}</p>}
          <p className="text-stone-700">{e.taken} de {e.capacity} vagas preenchidas.</p>
          <div className="flex flex-wrap gap-2">
            {e.status === 'publicado' && <Link href={`/eventos/${e.id}/checkin`} className="btn-primary min-h-11 px-4" data-testid="event-checkin-link">Check-in e inscritos</Link>}
            {(e.status === 'pendente' || e.status === 'recusado') && <Link href={`/eventos/${e.id}/editar`} className="btn-outline min-h-11 px-4" data-testid="event-edit">Corrigir e reenviar</Link>}
          </div>
          {e.status === 'publicado' && <p className="text-sm text-stone-600">Na entrada, leia o QR do ingresso com a câmera do celular: ele abre a tela de check-in com o código.</p>}
          {(e.status === 'pendente' || e.status === 'publicado') && !e.ended && (
            <details>
              <summary className="min-h-11 cursor-pointer content-center font-semibold">Cancelar evento</summary>
              <form action={eventAction} className="mt-2 space-y-2">{hidden}<input type="hidden" name="op" value="cancelar" />
                <label htmlFor="ev-cmot" className="label">Motivo do cancelamento</label>
                <input id="ev-cmot" name="motivo" required minLength={3} maxLength={300} className="input" />
                <button className="btn-outline min-h-11 px-4" data-testid="event-cancel">Cancelar e avisar os inscritos</button>
              </form>
            </details>
          )}
        </section>
      )}

      {!e.organizer && e.status === 'publicado' && (e.reported
        ? <p className="text-sm text-stone-600">Você denunciou este evento.</p>
        : (
          <details className="text-sm" data-testid="event-report">
            <summary className="min-h-11 cursor-pointer content-center text-stone-600">Denunciar evento</summary>
            <form action={eventAction} className="mt-2 space-y-2">{hidden}<input type="hidden" name="op" value="denunciar" />
              <label htmlFor="ev-mot" className="label">Motivo</label>
              <select id="ev-mot" name="motivo" className="input">{REPORT_REASONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
              <label htmlFor="ev-det" className="label">Detalhe (opcional)</label>
              <input id="ev-det" name="detalhe" maxLength={500} className="input" />
              <button className="btn-outline min-h-11 px-4">Enviar denúncia</button>
            </form>
          </details>
        ))}
    </div>
  );
}
