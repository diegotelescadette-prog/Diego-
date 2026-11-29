'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { eventError, normalizeTicket, parsePrice } from '@/lib/events-shared';
import { localToIso } from '@/lib/meetings-shared';

const Id = z.string().uuid();
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

export interface EventFormValues {
  id: string; tipo: string; titulo: string; sobre: string; palestrante: string; data: string; inicio: string; fim_data: string; fim: string;
  modo: string; local: string; bairro: string; link: string; vagas: string; preco: string; certificado: string;
}
export type EventFormState = { error: string; values: EventFormValues } | undefined;

/** Cria ou corrige um evento. Vai para a fila da equipe antes de ir ao ar. */
export async function saveEventAction(_: EventFormState, form: FormData): Promise<EventFormState> {
  const keys: (keyof EventFormValues)[] = ['id', 'tipo', 'titulo', 'sobre', 'palestrante', 'data', 'inicio', 'fim_data', 'fim', 'modo', 'local', 'bairro', 'link', 'vagas', 'preco', 'certificado'];
  const values = Object.fromEntries(keys.map((k) => [k, str(form, k)])) as unknown as EventFormValues;
  const starts = localToIso(values.data, values.inicio);
  const ends = localToIso(values.fim_data || values.data, values.fim);
  if (!starts || !ends) return { error: 'Escolha o dia e os horários de início e fim.', values };
  const price = parsePrice(values.preco);
  if (price === null) return { error: 'Preço inválido. Use, por exemplo, 25 ou 25,50. Deixe vazio se for gratuito.', values };
  const sb = await createClient();
  const { data, error } = await sb.rpc('save_event', {
    p_id: Id.safeParse(values.id).success ? values.id : null, p_kind: values.tipo, p_title: values.titulo, p_about: values.sobre,
    p_speaker: values.palestrante || null, p_starts_at: starts, p_ends_at: ends, p_mode: values.modo,
    p_place: values.modo === 'presencial' ? values.local : null, p_neighborhood: values.modo === 'presencial' && values.bairro ? Number(values.bairro) : null,
    p_online_url: values.modo === 'online' ? values.link : null, p_capacity: Number(values.vagas) || 0, p_price_cents: price,
    p_certificate: values.certificado === 'sim',
  });
  if (error) return { error: eventError(error.message), values };
  revalidatePath('/eventos');
  redirect(`/eventos/${data}?ok=${encodeURIComponent('Evento enviado. A equipe do Próximo confere e ele entra no ar assim que for aprovado.')}`);
}

function done(id: string, error: { message: string } | null, ok: string, hash = ''): never {
  revalidatePath(`/eventos/${id}`);
  revalidatePath('/eventos');
  revalidatePath('/agenda');
  redirect(`/eventos/${id}?${error ? `erro=${encodeURIComponent(eventError(error.message))}` : `ok=${encodeURIComponent(ok)}`}${hash}`);
}

export async function eventAction(form: FormData) {
  const id = Id.safeParse(form.get('evento'));
  if (!id.success) redirect('/eventos');
  const e = id.data;
  const op = str(form, 'op');
  const sb = await createClient();
  switch (op) {
    case 'inscrever': {
      const { error } = await sb.rpc('register_event', { p_event: e });
      done(e, error, 'Inscrição feita. Seu ingresso está aqui e na sua agenda.', '#ingresso');
    }
    case 'desistir': {
      const { error } = await sb.rpc('cancel_registration', { p_event: e });
      done(e, error, 'Inscrição cancelada. A vaga ficou livre para outra pessoa.');
    }
    case 'avaliar': {
      const { error } = await sb.rpc('rate_event', { p_event: e, p_rating: Number(form.get('nota')), p_comment: str(form, 'comentario') || null });
      done(e, error, 'Obrigado pela avaliação.');
    }
    case 'denunciar': {
      const { error } = await sb.rpc('report_event', { p_event: e, p_reason: str(form, 'motivo'), p_note: str(form, 'detalhe') || null });
      done(e, error, 'Denúncia enviada. A equipe do Próximo vai olhar.');
    }
    case 'cancelar': {
      const { error } = await sb.rpc('cancel_event', { p_event: e, p_reason: str(form, 'motivo') });
      done(e, error, 'Evento cancelado. Avisamos quem se inscreveu.');
    }
    default: redirect(`/eventos/${e}`);
  }
}

/** Check-in no local, pelo QR (que abre a tela com o código) ou digitando o código. */
export async function checkinAction(form: FormData) {
  const id = Id.safeParse(form.get('evento'));
  if (!id.success) redirect('/eventos');
  const code = normalizeTicket(str(form, 'codigo'));
  const sb = await createClient();
  const { data, error } = await sb.rpc('checkin_ticket', { p_event: id.data, p_code: code });
  revalidatePath(`/eventos/${id.data}/checkin`);
  const r = data as { name: string; already: boolean } | null;
  const msg = error ? `erro=${encodeURIComponent(eventError(error.message))}`
    : `ok=${encodeURIComponent(r?.already ? `${r.name} já tinha entrado.` : `Entrada confirmada: ${r?.name ?? 'participante'}.`)}`;
  redirect(`/eventos/${id.data}/checkin?${msg}`);
}
