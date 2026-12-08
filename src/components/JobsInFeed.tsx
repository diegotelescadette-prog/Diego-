import Link from 'next/link';
import { Glyph } from './CategoryIcon';
import { NAV_ICONS } from '@/lib/nav';
import type { FeedJob } from '@/lib/feed';

/**
 * Cartão de vagas novas, com Meu currículo e Anunciar vaga. No celular entra no meio do feed, com a cara de uma publicação;
 * no computador largo fica na coluna da direita (testId "coluna-vagas").
 */
export function JobsInFeed({ jobs, city, className = '', testId = 'feed-vagas' }: { jobs: FeedJob[]; city: string; className?: string; testId?: string }) {
  const t = `${testId}-t`;
  return (
    <article className={`post space-y-3 p-4 ${className}`} aria-labelledby={t} data-testid={testId}>
      <header className="flex items-center gap-3">
        <span className="ic ic-md mod-trabalho" aria-hidden="true"><Glyph d={NAV_ICONS.briefcase} size={22} /></span>
        <div className="min-w-0 flex-1">
          <h3 id={t} className="font-bold text-stone-900">Vagas em {city}</h3>
          <p className="text-sm text-stone-600">Ninguém paga para conseguir emprego aqui.</p>
        </div>
      </header>
      {jobs.length > 0 ? (
        <ul className="divide-y divide-line">
          {jobs.map((j) => (
            <li key={j.id}>
              <Link href={`/vagas/${j.id}`} className="flex min-h-12 items-center justify-between gap-3 py-2 hover:text-brand-700" data-testid="feed-vaga">
                <span className="min-w-0">
                  <span className="block font-semibold text-stone-900">{j.title}</span>
                  <span className="block text-sm text-stone-600">{j.company}{j.place ? ` · ${j.place}` : ''}</span>
                </span>
                <span aria-hidden="true" className="text-stone-400">›</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-stone-700">Nenhuma vaga nova agora. Deixe seu currículo pronto para quando aparecer.</p>
      )}
      <div className="grid grid-cols-3 gap-2">
        <Link href="/vagas" className="btn-primary min-h-11 px-2 text-center text-sm leading-tight" data-testid="feed-vagas-todas">Ver vagas</Link>
        <Link href="/curriculo" className="btn-outline min-h-11 px-2 text-center text-sm leading-tight" data-testid="feed-vagas-curriculo">Meu currículo</Link>
        <Link href="/vagas/nova" className="btn-outline min-h-11 px-2 text-center text-sm leading-tight" data-testid="feed-vagas-anunciar">Anunciar vaga</Link>
      </div>
    </article>
  );
}
