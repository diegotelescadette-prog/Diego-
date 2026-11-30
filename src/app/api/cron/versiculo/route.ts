import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendPush } from '@/lib/push';
import { verseDay, verseFor } from '@/lib/verses';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ok = (h: string | null) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !h) return false;
  const a = Buffer.from(h), b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/** Chamado pelo Cron da Vercel às 9h UTC (5h em Campo Grande): manda o versículo do dia a quem ativou as notificações. */
export async function GET(req: Request) {
  if (!ok(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const v = verseFor(verseDay());
  const sb = createAdminClient();
  const [{ data: subs }, { data: off }] = await Promise.all([
    sb.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').limit(20000),
    sb.from('notification_prefs').select('user_id').eq('verse', false),
  ]);
  const skip = new Set((off ?? []).map((r) => r.user_id));
  const r = await sendPush((subs ?? []).filter((s) => !skip.has(s.user_id)), {
    title: `Versículo do dia · ${v.ref}`, body: v.text, url: '/?versiculo=1', tag: 'versiculo',
  });
  return NextResponse.json({ ref: v.ref, ...r });
}
