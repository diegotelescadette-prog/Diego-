// Palestras e eventos: rótulos, preço, ingresso e mensagens de erro. Módulo puro.
export type EventKind = 'palestra' | 'curso' | 'oficina' | 'encontro';
export type EventStatus = 'pendente' | 'publicado' | 'recusado' | 'cancelado';

export const EVENT_KIND_LABEL: Record<EventKind, string> = { palestra: 'Palestra', curso: 'Curso', oficina: 'Oficina', encontro: 'Encontro da comunidade' };
export const EVENT_STATUS_LABEL: Record<EventStatus, string> = {
  pendente: 'Aguardando a equipe aprovar', publicado: 'No ar', recusado: 'Precisa de ajuste', cancelado: 'Cancelado',
};
export const REPORT_REASONS = [
  { key: 'golpe', label: 'Golpe ou pedido de dinheiro' }, { key: 'cobranca', label: 'Cobrança fora do combinado' },
  { key: 'falso', label: 'Evento falso' }, { key: 'ofensivo', label: 'Conteúdo ofensivo' }, { key: 'outro', label: 'Outro' },
] as const;

/** "Gratuito" ou "R$ 25,00" */
export function priceLabel(cents: number): string {
  if (!cents) return 'Gratuito';
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
}
/** "R$ 25,50" ou "25" → centavos; vazio é gratuito. */
export function parsePrice(v: string): number | null {
  const t = v.replace(/R\$|\s/g, '').trim();
  if (!t) return 0;
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t.replace(',', '.')) * 100);
}
/** Código do ingresso em dois blocos: "K7QX-2M9P". */
export const ticketLabel = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
export const normalizeTicket = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Vagas restantes em texto. */
export function spotsLabel(capacity: number, taken: number): string {
  const left = Math.max(capacity - taken, 0);
  if (left === 0) return 'Vagas esgotadas';
  return left === 1 ? 'Resta 1 vaga' : `Restam ${left} vagas`;
}
/** Duração em horas para o certificado: "2 horas", "1 hora e 30 minutos". */
export function durationLabel(startIso: string, endIso: string): string {
  const min = Math.max(Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000), 0);
  const h = Math.floor(min / 60), m = min % 60;
  const hs = h ? (h === 1 ? '1 hora' : `${h} horas`) : '';
  const ms = m ? `${m} minutos` : '';
  return [hs, ms].filter(Boolean).join(' e ') || '0 minutos';
}

const ERR: Record<string, string> = {
  not_verified: 'Para criar eventos, confirme primeiro quem você é (verificação de identidade ou de quem contrata).',
  invalid_kind: 'Escolha o tipo do evento.',
  invalid_title: 'O título precisa ter de 5 a 120 letras.',
  invalid_about: 'Conte sobre o evento em pelo menos 20 letras.',
  invalid_time: 'Escolha um início a partir de 2 horas daqui e até 6 meses.',
  invalid_end: 'O fim precisa ser depois do início (no máximo 3 dias).',
  invalid_place: 'Informe o endereço do evento.',
  invalid_url: 'Informe o link da transmissão (começando com https://).',
  invalid_capacity: 'Informe quantas vagas (de 1 a 5000).',
  invalid_price: 'Preço inválido.',
  invalid_reason: 'Conte o motivo em poucas palavras.',
  invalid_status: 'Este evento mudou. Atualize a página.',
  invalid_ticket: 'Ingresso não encontrado para este evento.',
  invalid_rating: 'Escolha de 1 a 5 estrelas.',
  sold_out: 'As vagas acabaram.',
  own_event: 'Você é quem organiza este evento.',
  rate_limited: 'Muitos eventos em pouco tempo. Tente de novo amanhã.',
  blocked_word: 'Quer reescrever com mais carinho? Algumas palavras não são aceitas no Próximo.',
  not_allowed: 'Você não tem acesso a este evento.',
};
export function eventError(m: string | undefined): string {
  const t = m ?? '';
  const k = Object.keys(ERR).find((x) => t.includes(x));
  return k ? ERR[k] : 'Não foi possível salvar. Tente de novo.';
}
