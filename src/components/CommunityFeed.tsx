import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { PostCard } from '@/components/PostCard';
import { FeedMore } from '@/components/FeedMore';
import { getCatalog, getNeighborhoods } from '@/lib/data';
import { getFeed } from '@/lib/posts';
import { getMyHood } from '@/lib/discover';
import { FEED_MODES, FEED_PAGE, feedHref, feedQuery, hasFilters, KIND_LABEL, nextCursor, POST_KINDS, readFilters, type PostView } from '@/lib/posts-shared';
import { generalMessage } from '@/lib/whatsapp';

const MAX_PAGES = 8;

type City = { id: number; slug: string; name: string };

/**
 * O feed da Início (V5): abas Para você · Seguindo · Recentes · Meu bairro e o botão Filtros (tipo, categoria e bairro),
 * as publicações e o carregamento contínuo (mais publicações aparecem ao chegar no fim; o link "Carregar mais"
 * funciona mesmo sem JavaScript, com ?pagina=N). Voltar de uma publicação devolve a lista e a posição.
 */
export async function CommunityFeed({ sp, city, userId, insert, insertLater }: {
  sp: Record<string, string | string[] | undefined>; city: City; userId: string;
  /** Cartão que entra no meio das publicações (as vagas), depois da terceira; só no feed sem filtros. */
  insert?: ReactNode;
  /** Segundo cartão (pessoas que você talvez conheça), depois da sexta publicação do Para você (ou da última, se houver menos), sem filtros. */
  insertLater?: ReactNode;
}) {
  const f = readFilters(sp);
  const pages = Math.min(MAX_PAGES, Math.max(1, Number(Array.isArray(sp.pagina) ? sp.pagina[0] : sp.pagina) || 1));
  const filtered = hasFilters(f);
  const base = { mode: f.mode, citySlug: city.slug, kind: f.kind, category: f.category, neighborhood: f.neighborhood };

  async function loadPosts(): Promise<{ posts: PostView[]; more: boolean }> {
    const out: PostView[] = [];
    for (let i = 0; i < pages; i++) {
      const last = out[out.length - 1];
      const page = await getFeed({
        ...base, limit: FEED_PAGE + 1,
        ...(f.mode === 'para_voce' ? { offset: out.length } : last ? { before: last.createdAt, beforeId: last.id } : {}),
      });
      out.push(...page.slice(0, FEED_PAGE));
      if (page.length <= FEED_PAGE) return { posts: out, more: false };
    }
    return { posts: out, more: out.length < 200 || f.mode !== 'para_voce' };
  }

  const [catalog, hoods, { posts, more }, myHood] = await Promise.all([getCatalog(), getNeighborhoods(city.id), loadPosts(), f.mode === 'bairro' ? getMyHood(userId) : Promise.resolve(null)]);
  const catName = catalog.find((c) => c.slug === f.category)?.name;
  const hoodName = hoods.find((n) => n.id === f.neighborhood)?.name;
  const place = hoodName ?? city.name;
  const activeCount = [f.kind, f.category, f.neighborhood].filter(Boolean).length;
  const publishHref = (tipo: string) => `/publicar?tipo=${tipo}${f.category ? `&categoria=${f.category}` : ''}`;

  return (
    <div className="space-y-4" data-testid="home-posts">
      <div className="feed-bar">
        <nav aria-label="Como ver o feed" className="feed-modes" data-testid="feed-modes">
          {FEED_MODES.map((m) => (
            <Link key={m.key} href={feedHref(f, { mode: m.key })} scroll={false} className="feed-mode"
              aria-current={f.mode === m.key ? 'page' : undefined} data-testid={`modo-${m.key}`}>{m.label}</Link>
          ))}
        </nav>
        {/* Tipo de publicação, categoria e bairro ficam guardados no botão Filtros, para o feed aparecer logo. */}
        <details className="feed-filter" data-testid="feed-filters">
          <summary className="feed-filter-btn" data-testid="feed-filters-btn">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
            <span className="feed-filter-label">Filtros</span>{activeCount > 0 && <span className="feed-filter-count">{activeCount}<span className="sr-only"> {activeCount === 1 ? 'ligado' : 'ligados'}</span></span>}
          </summary>
          <div className="feed-filter-panel">
            <p className="text-sm font-bold text-stone-900">Tipo de publicação</p>
            <nav aria-label="Tipo de publicação" className="feed-kinds" data-testid="feed-tabs">
              <Link href={feedHref(f, { kind: null })} className="qchip" aria-current={!f.kind ? 'page' : undefined} scroll={false}>Todos</Link>
              {POST_KINDS.map((k) => (
                <Link key={k.key} href={feedHref(f, { kind: k.key })} className="qchip" aria-current={f.kind === k.key ? 'page' : undefined} scroll={false}>{k.plural}</Link>
              ))}
            </nav>
            <form method="get" action="/" className="mt-3 grid gap-2 border-t border-line pt-3 sm:grid-cols-[1fr_1fr_auto]" aria-label="Filtrar publicações">
              {f.kind && <input type="hidden" name="tipo" value={f.kind} />}
              {f.mode !== 'para_voce' && <input type="hidden" name="aba" value={FEED_MODES.find((m) => m.key === f.mode)!.param!} />}
              <div>
                <label htmlFor="f-cat" className="label text-sm">Categoria</label>
                <select id="f-cat" name="categoria" className="input" defaultValue={f.category ?? ''}>
                  <option value="">Todas as categorias</option>
                  {catalog.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="f-bairro" className="label text-sm">Bairro</label>
                <select id="f-bairro" name="bairro" className="input" defaultValue={f.neighborhood ?? ''}>
                  <option value="">Todos os bairros</option>
                  {hoods.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </div>
              <button type="submit" className="btn-outline min-h-11 self-end px-4">Filtrar</button>
            </form>
          </div>
        </details>
      </div>
      {filtered && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="active-filters">
          <span className="font-semibold text-stone-700">Filtros:</span>
          {f.kind && <Link href={feedHref(f, { kind: null })} className="filter-chip" aria-label={`Tirar filtro ${KIND_LABEL[f.kind]}`}>{KIND_LABEL[f.kind]} ✕</Link>}
          {catName && <Link href={feedHref(f, { category: null })} className="filter-chip" aria-label={`Tirar filtro ${catName}`}>{catName} ✕</Link>}
          {hoodName && <Link href={feedHref(f, { neighborhood: null })} className="filter-chip" aria-label={`Tirar filtro ${hoodName}`}>{hoodName} ✕</Link>}
          <Link href={feedHref(f, { kind: null, category: null, neighborhood: null })} className="font-semibold text-brand-700 underline">Limpar filtros</Link>
        </div>
      )}

      <section aria-labelledby="feed-titulo" className="space-y-4" id="feed">
        <h2 id="feed-titulo" className="sr-only">Publicações</h2>
        {f.mode === 'bairro' && posts.length > 0 && myHood && (
          <p className="px-1 text-sm text-stone-600" data-testid="feed-bairro-nome">O que acontece no {myHood.name}: publicações do bairro, de quem mora e de quem atende aí.</p>
        )}
        {posts.map((p, i) => (
          <Fragment key={p.id}>
            <PostCard post={p} viewerId={userId} message={generalMessage(p.service ?? p.category ?? 'um serviço', place, false)} />
            {insert && !filtered && i === Math.min(2, posts.length - 1) && insert}
            {insertLater && !filtered && f.mode === 'para_voce' && i === Math.min(5, posts.length - 1) && insertLater}
          </Fragment>
        ))}
        {insert && !filtered && !posts.length && f.mode !== 'seguindo' && insert}
        {posts.length > 0 && (
          <FeedMore query={feedQuery(f)} cursor={more ? nextCursor(f.mode, posts, 0) : null} place={place} viewerId={userId}
            fallbackHref={feedHref(f, { pages: pages + 1 })} />
        )}
        {!posts.length && f.mode === 'seguindo' && !filtered && (
          <div className="post p-5 text-stone-700" data-testid="feed-empty-following">
            <p className="font-bold text-stone-900">Ninguém para acompanhar por aqui ainda</p>
            <p className="mt-1">Aqui aparecem as publicações de quem você segue e das suas conexões. Abra o perfil de um profissional e toque em Seguir, ou conecte-se com quem você conhece.</p>
            <Link href={feedHref(f, { mode: 'para_voce' })} className="btn-primary mt-3 min-h-11 px-4">Ver Para você</Link>
          </div>
        )}
        {!posts.length && filtered && (
          <div className="post p-5 text-stone-700" data-testid="feed-empty-filter">
            <p>Nenhuma publicação com esses filtros ainda.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={feedHref(f, { kind: null, category: null, neighborhood: null })} className="btn-primary min-h-11 px-4">Tirar os filtros</Link>
              <Link href={publishHref('pedido')} className="btn-outline min-h-11 px-4">Pedir uma indicação</Link>
            </div>
          </div>
        )}
        {!posts.length && !filtered && f.mode === 'bairro' && (
          <div className="post p-5 text-stone-700" data-testid="feed-empty-bairro">
            {myHood ? (
              <>
                <p className="font-bold text-stone-900">Ainda nada no {myHood.name}</p>
                <p className="mt-1">Seja a primeira pessoa a contar uma novidade do bairro ou a pedir uma indicação para os vizinhos.</p>
                <Link href={publishHref('dia_a_dia')} className="btn-primary mt-3 min-h-11 px-4">Publicar no bairro</Link>
              </>
            ) : (
              <>
                <p className="font-bold text-stone-900">Qual é o seu bairro?</p>
                <p className="mt-1">Seu cadastro está sem bairro, então ainda não dá para mostrar o que acontece perto de você.</p>
                <Link href={feedHref(f, { mode: 'recentes' })} className="btn-primary mt-3 min-h-11 px-4">Ver Recentes</Link>
              </>
            )}
          </div>
        )}
        {!posts.length && !filtered && f.mode !== 'seguindo' && f.mode !== 'bairro' && (
          <div className="post p-5 text-stone-700" data-testid="feed-empty">
            <p className="text-lg font-bold text-stone-900">A comunidade está começando</p>
            <p className="mt-1">Seja a primeira pessoa a mostrar um trabalho ou pedir uma indicação em {city.name}.</p>
            <Link href="/criar" className="btn-primary mt-3 min-h-11 px-4">Criar publicação</Link>
          </div>
        )}
      </section>
    </div>
  );
}
