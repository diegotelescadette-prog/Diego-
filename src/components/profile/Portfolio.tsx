'use client';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { togglePortfolio } from '@/app/pessoa/actions';
import type { PostView } from '@/lib/posts-shared';

export interface PortfolioTile { post: PostView; doneOn: string | null; pinned: boolean }

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const dateText = (doneOn: string | null, created: string) => {
  const d = doneOn ? new Date(`${doneOn}T12:00:00`) : new Date(created);
  return `${doneOn ? 'Feito em ' : ''}${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

/**
 * Aba Portfólio: galeria dos trabalhos (foto ou vídeo, Antes/Depois, serviço, data e o cliente quando ele confirmou).
 * A dona escolhe com a estrela quais aparecem; sem escolha, aparecem todos os trabalhos.
 */
export function Portfolio({ items, owner, auto }: { items: PortfolioTile[]; owner: boolean; auto: boolean }) {
  const [list, setList] = useState(items);
  const [msg, setMsg] = useState<string | null>(null);
  const [, start] = useTransition();
  function toggle(id: string, on: boolean) {
    setList((l) => l.map((x) => (x.post.id === id ? { ...x, pinned: on } : x)));
    start(async () => {
      const r = await togglePortfolio(id, on);
      if (!r.ok) { setList((l) => l.map((x) => (x.post.id === id ? { ...x, pinned: !on } : x))); setMsg(r.message ?? 'Não foi possível agora.'); }
    });
  }
  const anyPinned = list.some((x) => x.pinned);
  return (
    <section aria-labelledby="pf-port" className="space-y-3 p-4 sm:p-5" data-testid="profile-portfolio">
      <h2 id="pf-port" className="sr-only">Portfólio</h2>
      {owner && (
        <p className="text-sm text-stone-600" data-testid="portfolio-tip">
          {anyPinned ? 'Quem visita vê só os trabalhos com estrela, nesta ordem.' : 'Toque na estrela dos seus melhores trabalhos. Enquanto não escolher, aparecem todos.'}
          {' '}<Link href="/publicar?tipo=trabalho" className="font-semibold text-brand-700 underline">Mostrar um trabalho novo</Link>
        </p>
      )}
      {!owner && auto && list.length > 0 && <p className="sr-only">Todos os trabalhos publicados.</p>}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {list.map(({ post: p, doneOn, pinned }) => {
          const cover = p.media.find((m) => m.kind === 'foto') ?? p.media[0];
          const beforeAfter = p.media.some((m) => m.label === 'antes') && p.media.some((m) => m.label === 'depois');
          const client = p.clientReview?.status === 'confirmado' ? p.clientReview : null;
          return (
            <li key={p.id} className="portfolio-tile" data-testid="portfolio-item" data-pinned={pinned}>
              <Link href={`/comunidade/${p.id}`} className="block">
                <span className="portfolio-media">
                  {cover?.kind === 'video'
                    // eslint-disable-next-line jsx-a11y/media-has-caption
                    ? <video src={cover.url} preload="metadata" muted playsInline />
                    // eslint-disable-next-line @next/next/no-img-element
                    : cover ? <img src={cover.url} alt={p.body ? p.body.slice(0, 80) : `Trabalho de ${p.author.name}`} loading="lazy" /> : null}
                  {beforeAfter && <span className="portfolio-badge" data-testid="portfolio-antes-depois">Antes e depois</span>}
                  {!beforeAfter && cover?.kind === 'video' && <span className="portfolio-badge">Vídeo</span>}
                </span>
                <span className="block px-2 pb-2 pt-1.5">
                  <span className="block truncate text-sm font-semibold text-stone-900">{p.service ?? p.category ?? 'Trabalho'}</span>
                  <span className="block text-xs text-stone-600" data-testid="portfolio-date">{dateText(doneOn, p.createdAt)}</span>
                  {client && <span className="block truncate text-xs text-oliva-800" data-testid="portfolio-client">Cliente: {client.name}{client.rating ? ` · ${client.rating} de 5` : ''}</span>}
                </span>
              </Link>
              {owner && (
                <button type="button" className={`portfolio-star${pinned ? ' on' : ''}`} aria-pressed={pinned} data-testid="portfolio-pin"
                  aria-label={pinned ? 'Tirar do portfólio' : 'Pôr no portfólio'} onClick={() => toggle(p.id, !pinned)}>{pinned ? '★' : '☆'}</button>
              )}
            </li>
          );
        })}
      </ul>
      {msg && <p role="alert" className="text-sm text-red-800">{msg}</p>}
    </section>
  );
}
