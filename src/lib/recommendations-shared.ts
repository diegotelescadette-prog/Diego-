/** Indicações da rede: textos e regras que valem no cliente e no servidor. */

export type Recommendations = {
  total: number; network: number; names: string[];
  notes: { name: string; note: string; network: boolean }[];
  mine: boolean; my_note: string | null;
};

export const NOTE_MAX = 280;

/** "Indicado por 1 pessoa" / "Indicado por 12 pessoas". */
export function recommendedLabel(total: number): string {
  return `Indicado por ${total} ${total === 1 ? 'pessoa' : 'pessoas'}`;
}

/** "Joana indicou", "Joana e Pedro indicaram", "Joana, Pedro e mais 3 que você conhece indicaram". */
export function networkLabel(network: number, names: string[]): string | null {
  if (network <= 0) return null;
  const shown = names.slice(0, network >= 3 && names.length >= 2 ? 2 : names.length);
  const rest = network - shown.length;
  if (shown.length === 0) return `${network} ${network === 1 ? 'pessoa que você conhece indicou' : 'pessoas que você conhece indicaram'}`;
  const verb = network === 1 ? 'indicou' : 'indicaram';
  if (rest > 0) return `${shown.join(', ')} e mais ${rest} que você conhece ${verb}`;
  return `${shown.length === 2 ? `${shown[0]} e ${shown[1]}` : shown[0]} ${verb}`;
}

export function recommendError(message: string | undefined): string {
  if (!message) return 'Não foi possível salvar agora. Tente de novo.';
  if (message.includes('blocked_word')) return 'O recado tem uma palavra que não é aceita aqui. Ajuste e tente de novo.';
  if (message.includes('rate_limited')) return 'Você fez muitas indicações hoje. Tente amanhã.';
  if (message.includes('not_allowed')) return 'Não é possível indicar este perfil.';
  return 'Não foi possível salvar agora. Tente de novo.';
}

export function normalize(raw: unknown): Recommendations | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Recommendations;
  return {
    total: Number(r.total ?? 0), network: Number(r.network ?? 0), names: Array.isArray(r.names) ? r.names : [],
    notes: Array.isArray(r.notes) ? r.notes : [], mine: !!r.mine, my_note: r.my_note ?? null,
  };
}
