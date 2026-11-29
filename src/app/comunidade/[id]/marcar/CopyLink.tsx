'use client';

import { useState } from 'react';

/** Link de convite: copiar ou mandar pelo WhatsApp (o prestador escolhe o contato no próprio WhatsApp). */
export function CopyLink({ link, text }: { link: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="space-y-2">
      <input readOnly value={link} aria-label="Link de convite" className="input" data-testid="invite-link" onFocus={(e) => e.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className="btn-primary min-h-11 px-4">Mandar pelo WhatsApp</a>
        <button type="button" className="btn-outline min-h-11 px-4" onClick={() => navigator.clipboard?.writeText(link).then(() => setDone(true), () => setDone(false))}>
          {done ? 'Link copiado' : 'Copiar link'}
        </button>
      </div>
    </div>
  );
}
