import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cancelMeetingAction, helpAction, meetingAction, rescheduleMeetingAction } from '../actions';
import { CopyLink } from '@/components/CopyLink';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { dayBox } from '@/lib/booking-shared';
import { getUser } from '@/lib/data';
import { localDate } from '@/lib/interviews';
import { getMeeting } from '@/lib/meetings';
import { formatPhone, hourOf, maskedPhone, MEETING_KIND_LABEL, MEETING_STATUS_LABEL, meetingWhen, shareText } from '@/lib/meetings-shared';
import { siteUrl } from '@/lib/site';

export const metadata: Metadata = { title: 'Encontro' };
export const dynamic = 'force-dynamic';

const PLACE_NOTE = {
  comercial: 'Endereço comercial conferido pela equipe do Próximo.',
  publico: 'Local público sugerido pelo Próximo.',
  combinado: 'Endereço combinado entre vocês. Se for o primeiro encontro, prefira um local público.',
} as const;

/** Tela do encontro: dados, resposta, e os recursos de segurança (check-in, alguém de confiança, ajuda, telefone mascarado). */
export default async function Encontro({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/encontros/${id}`)}`);
  const m = await getMeeting(id);
  if (!m) notFound();
  const d = dayBox(localDate(m.starts_at));
  const when = meetingWhen(m.starts_at, m.ends_at);
  const where = m.mode === 'video' ? 'Chamada de vídeo' : m.place ?? '';
  const open = (m.status === 'proposta' || m.status === 'confirmada') && new Date(m.ends_at) > new Date();
  const confirmed = m.status === 'confirmada';
  const hidden = <input type="hidden" name="encontro" value={m.id} />;
  const link = m.share_token ? `${await siteUrl()}/acompanhar/${m.share_token}` : null;
  const wa = link ? `https://wa.me/?text=${encodeURIComponent(shareText({ title: m.title, when, place: where, other: m.other.name, link }))}` : null;
  const vagaHref = m.interview ? (m.organizer ? `/minhas-vagas/${m.interview.job}/c/${m.interview.application}` : '/minhas-candidaturas') : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-24">
      <Link href="/agenda" className="text-sm font-semibold text-brand-700 underline">Minha agenda</Link>
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="meeting-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="meeting-msg">{sp.erro}</p>}

      <header className="card space-y-4 p-5" data-testid="meeting-header">
        <div className="flex flex-wrap items-center gap-2">
          <span className="soft-tag mod-encontros text-xs">{MEETING_KIND_LABEL[m.kind]}</span>
          <span className={`st-tag ${m.status === 'confirmada' ? 'st-concluido' : m.status === 'proposta' ? 'st-solicitado' : 'st-cancelado'}`} data-testid="meeting-status">
            {confirmed ? 'Encontro confirmado' : MEETING_STATUS_LABEL[m.status]}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span className="date-box" aria-hidden="true"><small>{d.weekday}</small><strong>{d.day}</strong><small>{d.month}</small></span>
          <div className="min-w-0">
            <h1 className="text-2xl text-stone-900">{m.title}</h1>
            <p className="text-stone-700" data-testid="meeting-when">{when}</p>
          </div>
        </div>
        <div className="space-y-1" data-testid="meeting-place">
          {m.mode === 'video'
            ? <p className="text-stone-800">Chamada de vídeo{confirmed && m.video_url && <> · <a href={m.video_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 underline">Entrar na chamada</a></>}</p>
            : <p className="font-semibold text-stone-900">{m.place}</p>}
          {m.place_verified && <VerifiedBadge label="Local verificado" />}
          {m.place_kind && <p className="text-sm text-stone-600">{PLACE_NOTE[m.place_kind]}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="meeting-other">
          <span className="text-stone-700">Com</span>
          <Link href={`/pessoa/${m.other.id}`} className="font-bold text-stone-900 hover:underline">{m.other.name}</Link>
          {m.other.verified && <VerifiedBadge />}
        </div>
        {m.other.absences >= 2 && (
          <p className="rounded-xl bg-hoje-100 p-3 text-sm text-stone-900" data-testid="meeting-absences">
            Atenção: {m.other.name} faltou ou cancelou em cima da hora {m.other.absences} vezes nos últimos 6 meses.
          </p>
        )}
        {m.note && <p className="whitespace-pre-wrap rounded-xl bg-paper p-3 text-stone-800">{m.note}</p>}
        {m.status === 'cancelada' && m.cancel_reason && <p className="text-stone-700" data-testid="meeting-cancel-reason">Motivo: {m.cancel_reason}</p>}

        {m.awaiting_me && open && (
          <form action={meetingAction} className="flex flex-wrap gap-2">{hidden}
            <button name="op" value="aceitar" className="btn-primary min-h-12 px-5" data-testid="meeting-accept">Confirmar presença</button>
            <button name="op" value="recusar" className="btn-ghost min-h-12 px-4" data-testid="meeting-decline">Não posso</button>
          </form>
        )}
        {m.status === 'proposta' && !m.awaiting_me && open && <p className="text-stone-700" data-testid="meeting-waiting">Aguardando {m.other.name} confirmar.</p>}
      </header>

      {confirmed && (
        <section aria-labelledby="seg-t" className="card space-y-5 p-5" data-testid="meeting-safety">
          <h2 id="seg-t" className="text-xl text-stone-900">Para o seu encontro ser seguro</h2>

          <div className="space-y-2">
            <h3 className="font-bold text-stone-900">Check-in e check-out</h3>
            {m.checkin_at
              ? <p className="text-stone-700" data-testid="my-checkin">Você chegou às {hourOf(m.checkin_at)}{m.checkout_at ? ` e saiu às ${hourOf(m.checkout_at)}` : ''}.</p>
              : <p className="text-sm text-stone-600">Faça o check-in quando chegar. Quem acompanha você pelo link fica sabendo.</p>}
            <p className="text-sm text-stone-700" data-testid="other-checkin">
              {m.other.checkin_at ? `${m.other.name} chegou às ${hourOf(m.other.checkin_at)}${m.other.checkout_at ? ` e saiu às ${hourOf(m.other.checkout_at)}` : ''}.` : `${m.other.name} ainda não fez check-in.`}
            </p>
            <form action={meetingAction} className="flex flex-wrap gap-2">{hidden}
              {m.can_checkin && <button name="op" value="chegar" className="btn-primary min-h-12 px-5" data-testid="checkin">Cheguei</button>}
              {m.can_checkout && <button name="op" value="sair" className="btn-outline min-h-12 px-5" data-testid="checkout">Já saí</button>}
              {m.can_report_no_show && <button name="op" value="falta" className="btn-ghost min-h-12 px-4" data-testid="no-show">{m.other.name} não veio</button>}
            </form>
            {m.reported_no_show && <p className="text-sm text-stone-600">Você avisou que a outra pessoa não veio.</p>}
          </div>

          <div className="space-y-2" data-testid="meeting-share">
            <h3 className="font-bold text-stone-900">Compartilhar com alguém de confiança</h3>
            <p className="text-sm text-stone-600">A pessoa recebe um link com o dia, o local e com quem você vai se encontrar, e vê quando você chegar e sair. Não precisa ter conta.</p>
            {link && wa ? (
              <div className="flex flex-wrap items-start gap-2">
                <a href={wa} target="_blank" rel="noopener noreferrer" className="btn-primary min-h-11 px-4" data-testid="share-whatsapp">Enviar pelo WhatsApp</a>
                <CopyLink url={link} className="btn-outline min-h-11 px-4" />
                <form action={meetingAction}>{hidden}<button name="op" value="parar" className="btn-ghost min-h-11 px-3" data-testid="share-stop">Desligar o link</button></form>
              </div>
            ) : (
              <form action={meetingAction}>{hidden}<button name="op" value="compartilhar" className="btn-outline min-h-11 px-4" data-testid="share-create">Criar link para compartilhar</button></form>
            )}
          </div>

          <div className="space-y-2" data-testid="meeting-phone">
            <h3 className="font-bold text-stone-900">Telefone</h3>
            {m.phone
              ? <p className="text-stone-900">Telefone de {m.other.name}: <a href={`tel:+55${m.phone}`} className="font-bold text-brand-700 underline" data-testid="phone-full">{formatPhone(m.phone)}</a></p>
              : <p className="text-stone-700"><span data-testid="phone-masked">{maskedPhone(m.phone_last2)}</span>. O telefone aparece quando vocês dois aceitarem mostrar.</p>}
            {!m.phone && m.other_share_phone && <p className="text-sm text-stone-600">{m.other.name} já aceitou mostrar o telefone.</p>}
            <form action={meetingAction}>{hidden}
              {m.my_share_phone
                ? <button name="op" value="esconder" className="btn-ghost min-h-11 px-3">Esconder o meu telefone</button>
                : <button name="op" value="telefone" className="btn-outline min-h-11 px-4" data-testid="phone-share">Mostrar o meu telefone para {m.other.name}</button>}
            </form>
            <p className="text-sm text-stone-600">A conversa pelo Próximo fica registrada. Nunca pague adiantado para quem você não conhece.</p>
          </div>
        </section>
      )}

      {(confirmed || m.status === 'proposta') && (
        <a href={`/api/encontros/${m.id}/calendario`} className="btn-outline min-h-11 w-full px-4" data-testid="meeting-ics">Adicionar ao calendário do celular</a>
      )}

      {open && (
        <section aria-label="Remarcar ou cancelar" className="space-y-2">
          {m.kind === 'entrevista' && vagaHref
            ? <Link href={vagaHref} className="btn-ghost min-h-11 px-3">Ver a candidatura</Link>
            : (
              <details className="card p-4" data-testid="meeting-reschedule">
                <summary className="min-h-11 cursor-pointer content-center font-semibold">Remarcar</summary>
                <form action={rescheduleMeetingAction} className="mt-3 space-y-3">{hidden}
                  <div className="grid grid-cols-2 gap-3">
                    <div><label htmlFor="r-data" className="label">Novo dia</label><input id="r-data" name="data" type="date" required min={localDate(new Date().toISOString())} className="input" /></div>
                    <div><label htmlFor="r-hora" className="label">Nova hora</label><input id="r-hora" name="hora" type="time" required className="input" /></div>
                  </div>
                  <div><label htmlFor="r-motivo" className="label">Motivo da mudança (opcional)</label><input id="r-motivo" name="motivo" maxLength={300} className="input" /></div>
                  <button className="btn-primary min-h-11 px-4">Enviar novo horário</button>
                </form>
              </details>
            )}
          <details className="card p-4" data-testid="meeting-cancel">
            <summary className="min-h-11 cursor-pointer content-center font-semibold">Cancelar encontro</summary>
            <form action={cancelMeetingAction} className="mt-3 space-y-3">{hidden}
              <div><label htmlFor="c-motivo" className="label">Motivo do cancelamento</label><input id="c-motivo" name="motivo" required minLength={3} maxLength={300} className="input" /></div>
              {confirmed && <p className="text-sm text-stone-600">Cancelar a menos de 2 horas do encontro conta como falta no seu perfil.</p>}
              <button className="btn-outline min-h-11 px-4" data-testid="meeting-cancel-submit">Cancelar e avisar {m.other.name}</button>
            </form>
          </details>
        </section>
      )}

      {/* Botão de ajuda: sempre visível na tela do encontro. */}
      <details className="fixed bottom-24 right-4 z-30 max-w-[calc(100vw-2rem)] md:bottom-6" data-testid="help">
        <summary className="btn-primary ml-auto min-h-12 w-fit cursor-pointer list-none px-5 shadow-lg" data-testid="help-button">Ajuda</summary>
        <div className="card absolute bottom-14 right-0 w-80 max-w-[calc(100vw-2rem)] space-y-3 p-4 shadow-xl">
          <p className="font-bold text-stone-900">Precisa de ajuda agora?</p>
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            <a href="tel:190" className="btn-outline min-h-12 flex-col px-2">190<small>Polícia</small></a>
            <a href="tel:192" className="btn-outline min-h-12 flex-col px-2">192<small>SAMU</small></a>
            <a href="tel:180" className="btn-outline min-h-12 flex-col px-2">180<small>Mulher</small></a>
          </div>
          {m.help_open
            ? <p className="text-sm text-stone-700" data-testid="help-sent">A equipe do Próximo já recebeu o seu pedido de ajuda.</p>
            : (
              <form action={helpAction} className="space-y-2">{hidden}
                <label htmlFor="h-nota" className="label">Avisar a equipe do Próximo</label>
                <textarea id="h-nota" name="nota" rows={2} maxLength={500} className="input" placeholder="O que está acontecendo? (opcional)" />
                <button className="btn-outline min-h-11 w-full px-4" data-testid="help-send">Avisar a equipe</button>
              </form>
            )}
        </div>
      </details>
    </div>
  );
}
