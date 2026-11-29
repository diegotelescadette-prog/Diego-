import 'server-only';
import QRCode from 'qrcode';
import { createClient } from '@/lib/supabase/server';
import type { EventKind, EventStatus } from '@/lib/events-shared';

export interface EventRow {
  id: string; kind: EventKind; title: string; speaker: string | null; starts_at: string; ends_at: string; mode: 'presencial' | 'online';
  place: string | null; neighborhood: string | null; capacity: number; taken: number; price_cents: number; certificate: boolean;
  organizer_name: string; organizer_verified: boolean; registered: boolean;
}
export interface EventPage {
  id: string; kind: EventKind; title: string; about: string; speaker: string | null; starts_at: string; ends_at: string;
  mode: 'presencial' | 'online'; place: string | null; neighborhood: string | null; capacity: number; taken: number; price_cents: number;
  certificate: boolean; status: EventStatus; review_note: string | null; cancel_reason: string | null; organizer: boolean;
  organizer_id: string; organizer_name: string; organizer_verified: boolean; online_url: string | null;
  registration: { status: 'inscrito' | 'cancelado'; code: string | null; checked_in_at: string | null; rating: number | null; rating_comment: string | null } | null;
  started: boolean; ended: boolean; can_rate: boolean; certificate_ready: boolean; rating_avg: number | null; rating_count: number; reported: boolean;
}
export interface MyEventRow { id: string; kind: EventKind; title: string; starts_at: string; ends_at: string; mode: 'presencial' | 'online'; place: string | null; status: EventStatus; organizer: boolean; checked_in: boolean }
export interface Attendee { user_id: string; name: string; code: string; status: string; checked_in_at: string | null; created_at: string }

const UUID = /^[0-9a-f-]{36}$/;

export async function getEvents(opts: { days?: number; q?: string; limit?: number } = {}): Promise<EventRow[]> {
  const { data } = await (await createClient()).rpc('event_list', { p_days: opts.days ?? null, p_q: opts.q || null, p_limit: opts.limit ?? 30 });
  return ((data ?? []) as EventRow[]).map((e) => ({ ...e, taken: Number(e.taken) }));
}

export async function getEvent(id: string): Promise<EventPage | null> {
  if (!UUID.test(id)) return null;
  const { data } = await (await createClient()).rpc('event_page', { p_event: id });
  if (!data) return null;
  const e = data as EventPage;
  return { ...e, rating_avg: e.rating_avg === null ? null : Number(e.rating_avg), rating_count: Number(e.rating_count) };
}

export async function getMyEvents(past = false, limit = 30): Promise<MyEventRow[]> {
  const { data } = await (await createClient()).rpc('my_events', { p_past: past, p_limit: limit });
  return (data ?? []) as MyEventRow[];
}

export async function getAttendees(id: string): Promise<Attendee[]> {
  if (!UUID.test(id)) return [];
  const { data } = await (await createClient()).rpc('event_attendees', { p_event: id });
  return (data ?? []) as Attendee[];
}

/** QR do ingresso: abre a tela de check-in do organizador com o código já preenchido. */
export async function ticketQr(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1f1712', light: '#ffffff' } });
}
