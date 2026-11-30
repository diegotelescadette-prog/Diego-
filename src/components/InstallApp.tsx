'use client';
import { useEffect, useState } from 'react';

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
declare global { interface Window { __bip?: BIP | null } }

const KEY = 'instalar-dispensado';

/**
 * "Instalar o app": no Android/Chrome usa o convite do próprio navegador; no iPhone explica o caminho
 * (Compartilhar > Adicionar à Tela de Início). Some quando o app já está instalado ou o navegador não oferece.
 * `dismissible`: mostra "Agora não" e lembra a escolha neste aparelho.
 */
export function InstallApp({ dismissible = false }: { dismissible?: boolean }) {
  const [mode, setMode] = useState<'none' | 'prompt' | 'ios' | 'done'>('none');
  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    if (standalone) return;
    try { if (dismissible && localStorage.getItem(KEY)) return; } catch { /* sem armazenamento */ }
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
    if (ios) { setMode('ios'); return; }
    const ready = () => { if (window.__bip) setMode('prompt'); };
    ready();
    const installed = () => { window.__bip = null; setMode('done'); };
    window.addEventListener('bip-ready', ready);
    window.addEventListener('appinstalled', installed);
    return () => { window.removeEventListener('bip-ready', ready); window.removeEventListener('appinstalled', installed); };
  }, [dismissible]);

  if (mode === 'none') return null;
  const dismiss = () => { try { localStorage.setItem(KEY, '1'); } catch { /* sem armazenamento */ } setMode('none'); };
  async function install() {
    const e = window.__bip;
    if (!e) return;
    await e.prompt();
    const { outcome } = await e.userChoice;
    window.__bip = null;
    setMode(outcome === 'accepted' ? 'done' : 'none');
  }
  return (
    <section className="card flex flex-wrap items-center gap-3 p-4" aria-labelledby="instalar-t" data-testid="install-app">
      <img src="/icons/icon-192.png" alt="" width={48} height={48} className="rounded-xl" />
      <div className="min-w-0 flex-1 basis-48">
        <h2 id="instalar-t" className="font-bold">{mode === 'done' ? 'App instalado' : 'Instale o app no celular'}</h2>
        <p className="text-sm text-stone-700">
          {mode === 'done' ? 'Procure o ícone na tela inicial.'
            : mode === 'ios' ? 'No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”. Assim o versículo das 5h também chega como notificação.'
            : 'Fica com ícone na tela inicial e abre em tela cheia, sem ocupar espaço como um app de loja.'}
        </p>
      </div>
      {mode !== 'done' && (
        <div className="flex w-full justify-end gap-2 sm:w-auto">
          {mode === 'prompt' && <button type="button" className="btn-primary min-h-11 px-4" onClick={install} data-testid="install-btn">Instalar</button>}
          {dismissible && <button type="button" className="btn-ghost min-h-11 px-3" onClick={dismiss}>Agora não</button>}
        </div>
      )}
    </section>
  );
}
