import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendPush } from '@/lib/push';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ok = (h: string | null) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !h) return false;
  const a = Buffer.from(h), b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * Chamado pelo Cron da Vercel às segundas, 12h UTC (8h em Campo Grande): "Novidades do seu bairro" (V5, Fase 5).
 * O banco conta o que apareceu em cada bairro na semana e põe o aviso no sino (só números, no máximo um por semana,
 * só para quem deixou ligado). Quem ativou as notificações no celular recebe também lá, agrupado por bairro.
 */
export async function GET(req: Request) {
  if (!ok(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const sb = createAdminClient();
  await sb.rpc('purge_activity'); // dias de uso e visitas com mais de 13 meses saem
  const { data, error } = await sb.rpc('send_hood_digest');
  if (error) return NextResponse.json({ error: 'digest_failed' }, { status: 500 });
  const rows = (data ?? []) as { user_id: string; hood: string }[];
  const byHood = new Map<string, string[]>();
  for (const r of rows) byHood.set(r.hood, [...(byHood.get(r.hood) ?? []), r.user_id]);
  let sent = 0;
  for (const [hood, users] of byHood) {
    const { data: subs } = await sb.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', users.slice(0, 1000));
    const r = await sendPush(subs ?? [], { title: `Novidades no ${hood}`, body: 'Veja o que apareceu no seu bairro esta semana.', url: '/?aba=meu-bairro', tag: 'bairro' });
    sent += r.sent;
  }
  return NextResponse.json({ notified: rows.length, pushed: sent });
}
