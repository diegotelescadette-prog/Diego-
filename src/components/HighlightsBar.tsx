import Link from 'next/link';
import type { Highlight } from '@/lib/stories';

/** Círculos dos Destaques no perfil (coleções de Momentos que não somem em 24 horas). */
export function HighlightsBar({ ownerId, highlights }: { ownerId: string; highlights: Highlight[] }) {
  if (!highlights.length) return null;
  return (
    <nav aria-label="Destaques" className="stories" data-testid="highlights">
      {highlights.map((h) => (
        <Link key={h.id} href={`/destaques/${ownerId}?d=${h.id}`} className="story" data-testid="highlight">
          <span className="story-ring seen">
            {h.cover
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={h.cover} alt="" className="highlight-cover" />
              : <span className="story-plus" aria-hidden="true">★</span>}
          </span>
          <span className="story-name">{h.title}</span>
        </Link>
      ))}
    </nav>
  );
}
