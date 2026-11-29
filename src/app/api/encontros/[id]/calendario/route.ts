import { NextResponse } from 'next/server';
import { getMeeting } from '@/lib/meetings';
import { buildIcs, MEETING_KIND_LABEL } from '@/lib/meetings-shared';
import { siteUrl } from '@/lib/site';

/** Arquivo .ics do encontro, com lembretes 24 h e 1 h antes, para o calendário do celular. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await getMeeting(id);
  if (!m || (m.status !== 'confirmada' && m.status !== 'proposta')) return NextResponse.json({ error: 'Encontro não encontrado.' }, { status: 404 });
  const url = `${await siteUrl()}/encontros/${m.id}`;
  const ics = buildIcs({
    uid: m.id, title: `${m.title} (com ${m.other.name})`, start: m.starts_at, end: m.ends_at,
    location: m.mode === 'video' ? m.video_url : m.place,
    description: `${MEETING_KIND_LABEL[m.kind]} marcado pelo Próximo. Use os recursos de segurança do app: ${url}`, url,
  });
  return new NextResponse(ics, {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="encontro-proximo.ics"', 'Cache-Control': 'no-store' },
  });
}
