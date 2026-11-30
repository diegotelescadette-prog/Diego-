'use client';
import Link from 'next/link';
import { useRef } from 'react';
import { Avatar } from './Avatar';
import { Glyph } from './CategoryIcon';
import { NAV_ICONS } from '@/lib/nav';
import type { CreateOption } from '@/lib/create-options';

/** Campo "O que você quer compartilhar hoje?": abre uma folha com as formas de publicar (sem JavaScript, leva ao Criar). */
export function ComposeSheet({ name, photo, options }: { name: string; photo: string | null; options: CreateOption[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const feed = options.filter((o) => o.group === 'feed');
  const more = options.filter((o) => o.group === 'mais');
  return (
    <>
      <a href="/criar" className="compose-box" data-testid="home-compose" aria-haspopup="dialog"
        onClick={(e) => { if (dialog.current?.showModal) { e.preventDefault(); dialog.current.showModal(); } }}>
        <Avatar src={photo} name={name || 'Você'} size={44} round />
        <span className="compose-prompt">O que você quer compartilhar hoje?</span>
        <span className="hidden sm:inline-flex" aria-hidden="true"><span className="ic ic-sm mod-comunidade"><Glyph d={NAV_ICONS.photo} size={18} /></span></span>
      </a>
      <dialog ref={dialog} className="sheet" aria-labelledby="sheet-t" data-testid="compose-sheet"
        onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
        <div className="sheet-body">
          <div className="flex items-center justify-between gap-2">
            <h2 id="sheet-t" className="text-xl text-stone-900">O que você quer compartilhar?</h2>
            <button type="button" className="grid h-11 w-11 place-items-center rounded-full text-xl text-stone-600 hover:bg-stone-100" aria-label="Fechar" onClick={() => dialog.current?.close()}>✕</button>
          </div>
          <ul className="sheet-grid">
            {feed.map((o) => (
              <li key={o.key}>
                <Link href={o.href} className="sheet-option" data-testid={`compor-${o.key}`}>
                  <span className={`ic ic-md ${o.mod}`} aria-hidden="true"><Glyph d={NAV_ICONS[o.icon]} size={20} /></span>
                  <span className="font-semibold leading-snug text-stone-900">{o.title}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm font-semibold text-stone-700">Mais</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {more.map((o) => <li key={o.key}><Link href={o.href} className="qchip" data-testid={`compor-${o.key}`}>{o.title}</Link></li>)}
          </ul>
        </div>
      </dialog>
    </>
  );
}
