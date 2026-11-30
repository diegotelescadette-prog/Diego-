import 'server-only';
import webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';

export type PushPayload = { title: string; body: string; url?: string; tag?: string };

/** Chaves VAPID da Vercel. Sem elas, nada é enviado (o resto do app segue igual). */
export function pushConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

/** Envia para os aparelhos indicados e apaga os que o navegador já desativou (404/410). */
export async function sendPush(subs: { id: number; endpoint: string; p256dh: string; auth: string }[], payload: PushPayload) {
  if (!pushConfigured() || !subs.length) return { sent: 0, removed: 0 };
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://resolve-aqui-alpha.vercel.app', process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const body = JSON.stringify(payload);
  const gone: number[] = [];
  let sent = 0;
  for (let i = 0; i < subs.length; i += 50) {
    await Promise.all(subs.slice(i, i + 50).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 6 * 3600, urgency: 'normal' });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.id);
      }
    }));
  }
  if (gone.length) await createAdminClient().from('push_subscriptions').delete().in('id', gone);
  return { sent, removed: gone.length };
}
