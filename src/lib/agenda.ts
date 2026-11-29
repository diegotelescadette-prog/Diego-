import 'server-only';
import { getUpcoming } from '@/lib/booking';
import { dayBox, SLOT_LABEL, STATUS_LABEL } from '@/lib/booking-shared';
import { localDate } from '@/lib/interviews';
import { getMyEvents, type MyEventRow } from '@/lib/events';
import { EVENT_KIND_LABEL } from '@/lib/events-shared';
import { getMyMeetings, type MeetingRow } from '@/lib/meetings';
import { MEETING_KIND_LABEL, MEETING_STATUS_LABEL } from '@/lib/meetings-shared';

/** Um compromisso da agenda unificada: serviço agendado, encontro (reunião ou visita) ou entrevista de emprego. */
export interface AgendaItem {
  key: string; kind: 'servico' | 'atendimento' | 'entrevista' | 'encontro' | 'evento'; date: string; sort: string; href: string;
  tag: string; tagClass: string; title: string; when: string; status: string; awaiting: boolean;
}

const SLOT_HOUR = { manha: '08:00', tarde: '13:00', noite: '18:00' } as const;
const TZ = 'America/Campo_Grande';

export async function getAgenda(userId: string, limit = 20): Promise<AgendaItem[]> {
  const [bookings, meetings, events] = await Promise.all([getUpcoming(userId, limit), getMyMeetings(false, limit), getMyEvents(false, limit)]);
  const items: AgendaItem[] = bookings.map((b) => {
    const d = dayBox(b.scheduled_date);
    const mine = b.client_id === userId;
    return {
      key: `b-${b.id}`, kind: mine ? 'servico' : 'atendimento', date: b.scheduled_date, sort: `${b.scheduled_date}T${SLOT_HOUR[b.time_slot]}`,
      href: mine ? `/pedidos/${b.id}` : '/painel/pedidos', tag: mine ? 'Serviço' : 'Atendimento', tagClass: 'mod-servicos',
      title: b.items[0]?.name ?? b.service,
      when: `${d.weekday}, ${d.day} de ${d.month} · ${SLOT_LABEL[b.time_slot].toLowerCase()} · ${b.neighborhood}`,
      status: STATUS_LABEL[b.status], awaiting: false,
    };
  });
  for (const m of meetings) items.push(meetingItem(m));
  for (const e of events) items.push(eventItem(e));
  return items.sort((a, b) => a.sort.localeCompare(b.sort)).slice(0, limit);
}

/** Encontros, entrevistas e eventos que já passaram (para avisar falta, avaliar ou baixar o certificado). */
export async function getPastMeetings(limit = 30): Promise<AgendaItem[]> {
  const [m, e] = await Promise.all([getMyMeetings(true, limit), getMyEvents(true, limit)]);
  return [...m.map(meetingItem), ...e.map(eventItem)].sort((a, b) => b.sort.localeCompare(a.sort)).slice(0, limit);
}

function meetingItem(m: MeetingRow): AgendaItem {
  const date = localDate(m.starts_at);
  const d = dayBox(date);
  const hour = new Date(m.starts_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  const where = m.mode === 'video' ? 'chamada de vídeo' : m.place ?? 'presencial';
  const interview = m.kind === 'entrevista';
  return {
    key: `m-${m.id}`, kind: interview ? 'entrevista' : 'encontro', date, sort: `${date}T${hour}`, href: `/encontros/${m.id}`,
    tag: MEETING_KIND_LABEL[m.kind], tagClass: interview ? 'mod-trabalho' : 'mod-encontros',
    title: `${m.title} · com ${m.other_name}`,
    when: `${d.weekday}, ${d.day} de ${d.month} · ${hour} · ${where}`,
    status: m.awaiting_me ? 'Aguardando sua resposta' : m.status === 'proposta' ? `Aguardando ${m.other_name}` : m.status === 'confirmada' ? 'Confirmado' : MEETING_STATUS_LABEL[m.status],
    awaiting: m.awaiting_me,
  };
}

function eventItem(e: MyEventRow): AgendaItem {
  const date = localDate(e.starts_at);
  const d = dayBox(date);
  const hour = new Date(e.starts_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  return {
    key: `e-${e.id}`, kind: 'evento', date, sort: `${date}T${hour}`, href: `/eventos/${e.id}`,
    tag: EVENT_KIND_LABEL[e.kind], tagClass: 'mod-eventos', title: e.title,
    when: `${d.weekday}, ${d.day} de ${d.month} · ${hour} · ${e.mode === 'online' ? 'online' : e.place ?? ''}`,
    status: e.organizer ? (e.status === 'pendente' ? 'Você organiza · aguardando a equipe' : 'Você organiza') : e.checked_in ? 'Você esteve presente' : 'Inscrição confirmada',
    awaiting: false,
  };
}
