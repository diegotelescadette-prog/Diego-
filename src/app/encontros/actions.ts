'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { localToIso, meetingError } from '@/lib/meetings-shared';

const Id = z.string().uuid();
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

export interface MeetingFormValues {
  com: string; tipo: string; titulo: string; data: string; hora: string; duracao: string; modo: string;
  local: string; publico: string; endereco: string; video: string; obs: string;
}
export type MeetingFormState = { error: string; values: MeetingFormValues } | undefined;

/** Marca um encontro. O horário é o de Campo Grande. */
export async function createMeetingAction(_: MeetingFormState, form: FormData): Promise<MeetingFormState> {
  const values: MeetingFormValues = {
    com: str(form, 'com'), tipo: str(form, 'tipo'), titulo: str(form, 'titulo'), data: str(form, 'data'), hora: str(form, 'hora'),
    duracao: str(form, 'duracao'), modo: str(form, 'modo'), local: str(form, 'local'), publico: str(form, 'publico'),
    endereco: str(form, 'endereco'), video: str(form, 'video'), obs: str(form, 'obs'),
  };
  const guest = Id.safeParse(values.com);
  if (!guest.success) return { error: 'Escolha com quem é o encontro.', values };
  const starts = localToIso(values.data, values.hora);
  if (!starts) return { error: 'Escolha o dia e a hora.', values };
  const sb = await createClient();
  const { data, error } = await sb.rpc('create_meeting', {
    p_guest: guest.data, p_kind: values.tipo, p_title: values.titulo, p_starts_at: starts, p_duration: Number(values.duracao) || 60,
    p_mode: values.modo, p_place_kind: values.modo === 'presencial' ? values.local : null,
    p_safe_place: values.local === 'publico' && values.publico ? Number(values.publico) : null,
    p_place: values.local === 'combinado' ? values.endereco : null, p_video_url: values.modo === 'video' ? values.video : null,
    p_note: values.obs || null,
  });
  if (error) return { error: meetingError(error.message), values };
  revalidatePath('/agenda');
  redirect(`/encontros/${data}?ok=${encodeURIComponent('Convite enviado. O encontro aparece na agenda de vocês dois.')}`);
}

function done(id: string, error: { message: string } | null, ok: string): never {
  revalidatePath(`/encontros/${id}`);
  revalidatePath('/agenda');
  redirect(`/encontros/${id}?${error ? `erro=${encodeURIComponent(meetingError(error.message))}` : `ok=${encodeURIComponent(ok)}`}`);
}

/** Ações de um toque na tela do encontro. */
export async function meetingAction(form: FormData) {
  const id = Id.safeParse(form.get('encontro'));
  if (!id.success) redirect('/agenda');
  const m = id.data;
  const op = str(form, 'op');
  const sb = await createClient();
  switch (op) {
    case 'aceitar': case 'recusar': {
      const { error } = await sb.rpc('respond_meeting', { p_meeting: m, p_accept: op === 'aceitar' });
      done(m, error, op === 'aceitar' ? 'Encontro confirmado.' : 'Você avisou que não pode. A outra pessoa pode propor outro horário.');
    }
    case 'telefone': case 'esconder': {
      const { error } = await sb.rpc('set_meeting_phone', { p_meeting: m, p_share: op === 'telefone' });
      done(m, error, op === 'telefone' ? 'Você aceitou mostrar o seu telefone. Ele aparece quando a outra pessoa também aceitar.' : 'Seu telefone voltou a ficar escondido.');
    }
    case 'chegar': case 'sair': {
      const { error } = await sb.rpc('meeting_checkin', { p_meeting: m, p_out: op === 'sair' });
      done(m, error, op === 'chegar' ? 'Check-in feito. Quem acompanha você já sabe que você chegou.' : 'Check-out feito. Que bom que deu tudo certo.');
    }
    case 'compartilhar': case 'parar': {
      const { error } = await sb.rpc('meeting_share', { p_meeting: m, p_on: op === 'compartilhar' });
      done(m, error, op === 'compartilhar' ? 'Link criado. Mande para alguém de confiança.' : 'O link parou de funcionar.');
    }
    case 'falta': {
      const { error } = await sb.rpc('report_no_show', { p_meeting: m });
      done(m, error, 'Obrigado por avisar. A falta fica registrada no perfil da pessoa.');
    }
    default: redirect(`/encontros/${m}`);
  }
}

export async function cancelMeetingAction(form: FormData) {
  const id = Id.safeParse(form.get('encontro'));
  if (!id.success) redirect('/agenda');
  const sb = await createClient();
  const { error } = await sb.rpc('cancel_meeting', { p_meeting: id.data, p_reason: str(form, 'motivo') });
  done(id.data, error, 'Encontro cancelado. Avisamos a outra pessoa.');
}

export async function rescheduleMeetingAction(form: FormData) {
  const id = Id.safeParse(form.get('encontro'));
  if (!id.success) redirect('/agenda');
  const starts = localToIso(str(form, 'data'), str(form, 'hora'));
  const sb = await createClient();
  const { error } = starts
    ? await sb.rpc('reschedule_meeting', { p_meeting: id.data, p_starts_at: starts, p_reason: str(form, 'motivo') || null })
    : { error: { message: 'invalid_time' } };
  done(id.data, error, 'Novo horário enviado. A outra pessoa precisa confirmar.');
}

/** Botão de ajuda: avisa a equipe do Próximo. */
export async function helpAction(form: FormData) {
  const id = Id.safeParse(form.get('encontro'));
  if (!id.success) redirect('/agenda');
  const sb = await createClient();
  const { error } = await sb.rpc('meeting_help', { p_meeting: id.data, p_note: str(form, 'nota') || null });
  done(id.data, error, 'A equipe do Próximo recebeu o seu pedido de ajuda. Se estiver em perigo, ligue 190 agora.');
}
