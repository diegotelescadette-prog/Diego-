'use client';
import { useEffect, useState } from 'react';
import { savePushSubscription } from './actions';

const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';
const toBytes = (b64: string) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** Ativa ou desativa as notificações no celular (ou no computador) deste aparelho. */
export function PushToggle() {
  const [state, setState] = useState<'carregando' | 'indisponivel' | 'bloqueado' | 'ativo' | 'inativo'>('carregando');
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      if (!key || !('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') { setState('indisponivel'); return; }
      if (Notification.permission === 'denied') { setState('bloqueado'); return; }
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? 'ativo' : 'inativo');
    })().catch(() => setState('indisponivel'));
  }, []);

  async function on() {
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'bloqueado' : 'inativo'); return; }
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) });
      const j = sub.toJSON();
      const r = await savePushSubscription({ endpoint: sub.endpoint, p256dh: j.keys?.p256dh ?? '', auth: j.keys?.auth ?? '' });
      if (!r.ok) { await sub.unsubscribe(); setMsg('Não foi possível ativar agora. Tente de novo.'); return; }
      setState('ativo');
      setMsg('Pronto. Você recebe o versículo às 5h, mesmo com o app fechado.');
    } catch { setMsg('Este aparelho não aceitou as notificações. No iPhone, adicione o Próximo à Tela de Início e abra por lá.'); }
  }
  async function off() {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await savePushSubscription(null, sub.endpoint); await sub.unsubscribe(); }
    setState('inativo');
    setMsg('Notificações desativadas neste aparelho.');
  }

  if (state === 'carregando') return null;
  return (
    <div className="space-y-2" data-testid="push-toggle">
      {state === 'indisponivel' && <p className="text-sm text-stone-600">Este navegador não recebe notificações. O versículo continua na Início e no sino.</p>}
      {state === 'bloqueado' && <p className="text-sm text-stone-600">As notificações estão bloqueadas para o Próximo nas configurações do navegador.</p>}
      {state === 'inativo' && <button type="button" className="btn-outline min-h-11 px-4" onClick={on} data-testid="push-on">Receber notificações neste aparelho</button>}
      {state === 'ativo' && <button type="button" className="btn-ghost min-h-11 px-4" onClick={off} data-testid="push-off">Parar as notificações neste aparelho</button>}
      {msg && <p role="status" className="text-sm text-stone-700">{msg}</p>}
    </div>
  );
}
