'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PostCard } from './PostCard';
import type { PostView } from '@/lib/posts-shared';
import { generalMessage } from '@/lib/whatsapp';

/**
 * Carregamento contínuo do feed: ao chegar perto do fim, busca a próxima página em /api/feed e acrescenta as publicações.
 * Sem JavaScript (ou se a busca falhar), o link "Carregar mais" abre a mesma lista com uma página a mais.
 */
export function FeedMore({ query, cursor: first, place, viewerId, fallbackHref }: {
  query: string; cursor: string | null; place: string; viewerId: string; fallbackHref: string;
}) {
  const [posts, setPosts] = useState<PostView[]>([]);
  const [cursor, setCursor] = useState(first);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const sentinel = useRef<HTMLAnchorElement>(null);
  const seen = useRef(new Set<string>());

  const load = useCallback(async () => {
    if (!cursor || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/feed?${query}${query ? '&' : ''}cursor=${encodeURIComponent(cursor)}`, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { posts: PostView[]; cursor: string | null };
      const fresh = data.posts.filter((p) => !seen.current.has(p.id) && !document.querySelector(`[data-post-id="${p.id}"]`));
      fresh.forEach((p) => seen.current.add(p.id));
      setPosts((prev) => [...prev, ...fresh]);
      setCursor(data.cursor);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [cursor, busy, query]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !cursor || failed || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) void load(); }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, failed, load]);

  return (
    <>
      {posts.map((p) => (
        <PostCard key={p.id} post={p} viewerId={viewerId} message={generalMessage(p.service ?? p.category ?? 'um serviço', place, false)} />
      ))}
      {cursor ? (
        <a ref={sentinel} href={fallbackHref} className="btn-outline w-full" data-testid="load-more" aria-busy={busy}
          onClick={(e) => { if (!failed) { e.preventDefault(); void load(); } }}>
          {busy ? 'Carregando…' : 'Carregar mais'}
        </a>
      ) : (
        <p className="feed-end" data-testid="feed-end">Você está em dia. Vai lá viver o seu dia.</p>
      )}
    </>
  );
}
