import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getConnections, getInbox } from '@/lib/social';
import type { MeetingKind, MeetingStatus, PlaceKind } from '@/lib/meetings-shared';

export interface MeetingPlaces { commercial: string | null; public: { id: number; name: string; hint: string | null }[] }
export interface MeetingPage {
  id: string; kind: MeetingKind; title: string; starts_at: string; ends_at: string; duration: number; mode: 'presencial' | 'video';
  place: string | null; place_kind: PlaceKind | null; place_verified: boolean; video_url: string | null; note: string | null;
  status: MeetingStatus; awaiting_me: boolean; cancel_reason: string | null; cancelled_by_me: boolean; organizer: boolean;
  other: { id: string; name: string; verified: boolean; absences: number; checkin_at: string | null; checkout_at: string | null };
  phone: string | null; phone_last2: string | null; my_share_phone: boolean; other_share_phone: boolean;
  checkin_at: string | null; checkout_at: string | null; can_checkin: boolean; can_checkout: boolean; share_token: string | null;
  can_report_no_show: boolean; reported_no_show: boolean; help_open: boolean; interview: { job: string; application: string } | null;
}
export interface MeetingRow {
  id: string; kind: MeetingKind; title: string; starts_at: string; mode: 'presencial' | 'video'; place: string | null;
  status: MeetingStatus; awaiting_me: boolean; other_name: string; organizer: boolean; interview_id: string | null;
}
export interface SharedMeeting {
  person: string; other: string; other_verified: boolean; title: string; kind: MeetingKind; starts_at: string; ends_at: string;
  mode: 'presencial' | 'video'; place: string | null; place_kind: PlaceKind | null; status: MeetingStatus;
  checkin_at: string | null; checkout_at: string | null; help_at: string | null;
}

const UUID = /^[0-9a-f-]{36}$/;

export async function getMeetingPlaces(): Promise<MeetingPlaces> {
  const { data } = await (await createClient()).rpc('meeting_places');
  return (data as MeetingPlaces | null) ?? { commercial: null, public: [] };
}

export async function getMeeting(id: string): Promise<MeetingPage | null> {
  if (!UUID.test(id)) return null;
  const { data } = await (await createClient()).rpc('meeting_page', { p_meeting: id });
  return (data as MeetingPage | null) ?? null;
}

export async function getMyMeetings(past = false, limit = 30): Promise<MeetingRow[]> {
  const { data } = await (await createClient()).rpc('my_meetings', { p_past: past, p_limit: limit });
  return (data ?? []) as MeetingRow[];
}

export async function getSharedMeeting(token: string): Promise<SharedMeeting | null> {
  if (!/^[0-9a-f]{36}$/.test(token)) return null;
  const { data } = await (await createClient()).rpc('shared_meeting', { p_token: token });
  return (data as SharedMeeting | null) ?? null;
}

/** Com quem dá para marcar: conexões e pessoas com quem já existe conversa. */
export async function getMeetingPeople(): Promise<{ id: string; name: string }[]> {
  const [conns, inbox] = await Promise.all([getConnections(), getInbox()]);
  const out = new Map<string, string>();
  for (const c of conns) if (c.status === 'aceita') out.set(c.user_id, c.name);
  for (const r of inbox) if (!r.blocked && r.other_id) out.set(r.other_id, r.other_name);
  return [...out].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
