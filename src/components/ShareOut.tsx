'use client';
import { useState } from 'react';

/**
 * Enviar o link para fora do Ágape (Stories e Direct do Instagram, WhatsApp e outros apps do celular).
 * No celular abre o compartilhamento do aparelho; no computador copia o link.
 */
export function ShareOut({ path, title, label = 'Compartilhar', className = 'btn-outline min-h-11 px-4', block = false }: { path: string; title: string; label?: string; className?: string; block?: boolean }) {
  const [note, setNote] = useState<string | null>(null);
  async function go() {
    const url = `${window.location.origin}${path}`;
    try {
      if (navigator.share) { await navigator.share({ title, url }); return; }
      await navigator.clipboard.writeText(url);
      setNote('Link copiado. Cole no Instagram, no WhatsApp ou onde quiser.');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setNote(`Copie o link: ${url}`);
    }
  }
  return (
    <span className={`${block ? 'flex' : 'inline-flex'} flex-col gap-1`}>
      <button type="button" className={className} onClick={go} data-testid="share-out">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" /></svg>
        <span>{label}</span>
      </button>
      {note && <span role="status" className="text-sm text-stone-600">{note}</span>}
    </span>
  );
}
