// Encontros: rótulos, datas, telefone mascarado e o arquivo de calendário (.ics). Módulo puro.
export type MeetingKind = 'reuniao' | 'visita' | 'entrevista';
export type MeetingStatus = 'proposta' | 'confirmada' | 'recusada' | 'cancelada';
export type PlaceKind = 'publico' | 'comercial' | 'combinado';

export const MEETING_KIND_LABEL: Record<MeetingKind, string> = { reuniao: 'Reunião', visita: 'Visita para orçamento', entrevista: 'Entrevista' };
export const MEETING_STATUS_LABEL: Record<MeetingStatus, string> = {
  proposta: 'Aguardando resposta', confirmada: 'Confirmado', recusada: 'Recusado', cancelada: 'Cancelado',
};

export const TZ = 'America/Campo_Grande';

/** Data e hora do formulário (horário de Campo Grande, UTC−4, sem horário de verão) em ISO. */
export function localToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const d = new Date(`${date}T${time}:00-04:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** "sex., 5 de dez. · 14:00 às 15:00" */
export function meetingWhen(startIso: string, endIso?: string): string {
  const s = new Date(startIso);
  const day = s.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
  const h = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  return endIso ? `${day} · ${h(s)} às ${h(new Date(endIso))}` : `${day} · ${h(s)}`;
}

export const hourOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });

/** (67) 99999-1234 */
export function formatPhone(digits: string): string {
  const d = digits.replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}
/** Só os dois últimos números aparecem até os dois aceitarem mostrar o telefone. */
export const maskedPhone = (last2: string | null) => `(••) •••••-••${last2 ?? '••'}`;

const icsText = (t: string) => t.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsDate = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Arquivo de calendário com lembretes 24 h e 1 h antes. Linhas longas são dobradas como pede o formato. */
export function buildIcs(e: { uid: string; title: string; start: string; end: string; location?: string | null; description?: string | null; url?: string | null; now?: Date }): string {
  const enc = new TextEncoder();
  const bytes = (s: string) => enc.encode(s).length;
  const fold = (line: string) => {
    const out: string[] = [];
    let rest = line;
    while (bytes(rest) > 74) {
      let cut = 74;
      while (bytes(rest.slice(0, cut)) > 74) cut--;
      out.push(rest.slice(0, cut));
      rest = ' ' + rest.slice(cut);
    }
    out.push(rest);
    return out.join('\r\n');
  };
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Proximo//Encontros//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${e.uid}@proximo`, `DTSTAMP:${icsDate((e.now ?? new Date()).toISOString())}`,
    `DTSTART:${icsDate(e.start)}`, `DTEND:${icsDate(e.end)}`, `SUMMARY:${icsText(e.title)}`,
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(e.title)}`, 'TRIGGER:-PT24H', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(e.title)}`, 'TRIGGER:-PT1H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Texto que vai para a pessoa de confiança (WhatsApp ou copiar). */
export function shareText(p: { title: string; when: string; place: string; other: string; link: string }): string {
  return `Vou a um encontro marcado pelo Próximo e quero que você saiba onde estou.\n${p.title}\nQuando: ${p.when}\nOnde: ${p.place}\nCom: ${p.other}\nAcompanhe por aqui (mostra quando eu chegar e sair): ${p.link}`;
}

const ERR: Record<string, string> = {
  not_allowed: 'Você só pode marcar encontro com quem já conversa com você no Próximo.',
  invalid_kind: 'Escolha o tipo do encontro.',
  invalid_title: 'Dê um nome ao encontro (de 3 a 120 letras).',
  invalid_time: 'Escolha um horário a partir de 30 minutos daqui e até 90 dias.',
  invalid_duration: 'Escolha a duração.',
  invalid_place: 'Escolha um local público, o seu endereço comercial conferido ou escreva o endereço.',
  invalid_video: 'Informe o link da chamada de vídeo (começando com https://).',
  invalid_reason: 'Conte o motivo em poucas palavras.',
  invalid_status: 'Este encontro mudou. Atualize a página.',
  use_interview: 'Entrevistas são remarcadas pela página da vaga.',
  too_many_reschedules: 'Este encontro já foi remarcado muitas vezes. Cancele e marque outro.',
  rate_limited: 'Muitas tentativas em pouco tempo. Espere um pouco e tente de novo.',
  blocked_word: 'Quer reescrever com mais carinho? Algumas palavras não são aceitas no Próximo.',
  too_long: 'Texto muito longo.',
};
export function meetingError(m: string | undefined): string {
  const t = m ?? '';
  const k = Object.keys(ERR).find((x) => t.includes(x));
  return k ? ERR[k] : 'Não foi possível salvar. Tente de novo.';
}
