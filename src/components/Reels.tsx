'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { Avatar } from './Avatar';
import { Glyph, WhatsAppIcon } from './CategoryIcon';
import { useWhatsApp } from './useWhatsApp';
import { setReaction, sharePost, toggleSave } from '@/app/comunidade/actions';
import { KIND_LABEL, REACTIONS, type PostView, type ReactionKind } from '@/lib/posts-shared';
import { generalMessage } from '@/lib/whatsapp';

const THUMB = 'M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.5 2.5V9h5a2 2 0 0 1 2 2.3l-1.2 6.5A2 2 0 0 1 17.3 20H7';
const BUBBLE = 'M4 5h16v11H9l-5 4z';
const BOOKMARK = 'M6 3h12v18l-6-4-6 4z';
const SHARE = 'M7 17L17 7M9 7h8v8';

/** Um vídeo na tela: toca sem som só quando aparece; ações ao lado (Valeu, comentar, compartilhar, salvar) e o autor embaixo. */
function Reel({ post, viewerId, place, sound, onSound }: { post: PostView; viewerId: string; place: string; sound: boolean; onSound: () => void }) {
  const video = post.media.find((m) => m.kind === 'video')!;
  const box = useRef<HTMLElement>(null);
  const ref = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [react, setReact] = useState<{ mine: ReactionKind | null; total: number }>({
    mine: post.myReaction, total: REACTIONS.reduce((n, r) => n + (post.reactionCounts[r.key] ?? 0), 0),
  });
  const [saved, setSaved] = useState(post.saved);
  const [note, setNote] = useState<string | null>(null);
  const [, start] = useTransition();
  const mine = post.author.id === viewerId;
  const profile = post.author.slug ? `/p/${post.author.slug}` : `/pessoa/${post.author.id}`;
  const page = `/comunidade/${post.id}`;
  const { open: whatsapp, busy, err } = useWhatsApp(post.author.id, page, true, generalMessage(post.service ?? post.category ?? 'um serviço', place, false));

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    // Carrega quando está perto; toca quando ao menos 60% aparece; pausa quando sai.
    const nearIo = new IntersectionObserver(([e]) => { if (e.isIntersecting) setNear(true); }, { rootMargin: '100% 0px' });
    const playIo = new IntersectionObserver(([e]) => {
      const v = ref.current;
      if (!v) return;
      if (e.intersectionRatio >= 0.6) void v.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
      else { v.pause(); setPlaying(false); }
    }, { threshold: [0, 0.6, 1] });
    nearIo.observe(el); playIo.observe(el);
    return () => { nearIo.disconnect(); playIo.disconnect(); };
  }, []);
  useEffect(() => { if (ref.current) ref.current.muted = !sound; }, [sound, near]);

  function toggle() {
    const v = ref.current;
    if (!v) return;
    if (v.paused) void v.play().then(() => setPlaying(true)).catch(() => {}); else { v.pause(); setPlaying(false); }
  }
  function like() {
    const prev = react;
    const next = prev.mine ? null : 'valeu';
    setReact({ mine: next, total: prev.total + (next ? 1 : -1) });
    start(async () => { const r = await setReaction(post.id, next); if (!r.ok) setReact(prev); });
  }
  function save() {
    const next = !saved;
    setSaved(next);
    start(async () => { const r = await toggleSave(post.id, next); if (!r.ok) setSaved(!next); else setNote(next ? 'Salvo em Favoritos.' : 'Tirado dos salvos.'); });
  }
  function share() {
    if (post.shareable && !mine) {
      start(async () => { const r = await sharePost({ postId: post.id, body: '', audience: 'publico' }); setNote(r.message ?? (r.ok ? 'Compartilhado no seu feed.' : 'Não foi possível compartilhar.')); });
      return;
    }
    const url = `${window.location.origin}${page}`;
    void (navigator.share ? navigator.share({ url }).catch(() => {}) : navigator.clipboard.writeText(url).then(() => setNote('Link copiado.')).catch(() => setNote(`Copie o link: ${url}`)));
  }

  return (
    <article ref={box} className="reel" data-testid="reel" data-post-id={post.id} aria-label={`Vídeo de ${post.author.name}`}>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video ref={ref} src={near ? video.url : undefined} muted={!sound} loop playsInline preload={near ? 'metadata' : 'none'} className="reel-video"
        onClick={toggle} aria-label={post.body ? `Vídeo: ${post.body.slice(0, 80)}` : `Vídeo de ${post.author.name}`} data-testid="reel-video" />
      {!playing && <button type="button" className="reel-play" onClick={toggle} aria-label="Tocar vídeo">▶</button>}
      <button type="button" className="reel-sound" aria-pressed={sound} onClick={onSound} aria-label={sound ? 'Tirar o som' : 'Ativar o som'} data-testid="reel-sound">{sound ? '🔊' : '🔇'}</button>

      <div className="reel-actions">
        <button type="button" className={`reel-act${react.mine ? ' on' : ''}`} aria-pressed={!!react.mine} onClick={like} data-testid="reel-like">
          <Glyph d={THUMB} size={22} /><span>{react.total || 'Valeu'}</span>
        </button>
        <Link href={`${page}#comentar`} className="reel-act" data-testid="reel-comment"><Glyph d={BUBBLE} size={22} /><span>{post.comments || 'Comentar'}</span></Link>
        <button type="button" className="reel-act" onClick={share} data-testid="reel-share"><Glyph d={SHARE} size={22} /><span>{post.shares || 'Compartilhar'}</span></button>
        <button type="button" className={`reel-act${saved ? ' on' : ''}`} aria-pressed={saved} onClick={save} data-testid="reel-save"><Glyph d={BOOKMARK} size={22} /><span>{saved ? 'Salvo' : 'Salvar'}</span></button>
      </div>

      <div className="reel-info">
        <Link href={profile} className="flex items-center gap-2 font-bold" data-testid="reel-author">
          <Avatar src={post.author.avatar} name={post.author.name} size={36} round />
          <span className="truncate">{post.author.name}</span>
        </Link>
        <p className="text-sm opacity-90">{KIND_LABEL[post.kind]}{post.service ? ` · ${post.service}` : ''}{post.author.area ? ` · ${post.author.area}` : ''}</p>
        {post.body && <p className="reel-body">{post.body}</p>}
        {!mine && (post.author.isProvider && post.kind !== 'dia_a_dia' ? (
          <button type="button" className="post-btn post-zap mt-2 min-h-11" onClick={whatsapp} disabled={busy} data-testid="reel-zap"><WhatsAppIcon size={18} /> {busy ? 'Abrindo…' : 'Chamar no WhatsApp'}</button>
        ) : (
          <Link href={profile} className="reel-connect mt-2" data-testid="reel-profile">{post.author.isProvider ? 'Ver perfil' : 'Ver perfil e conectar'}</Link>
        ))}
        {(note || err) && <p role="status" className="mt-1 text-sm">{note ?? err}</p>}
      </div>
    </article>
  );
}

/** Lista vertical de vídeos com rolagem de um em um e carregamento dos próximos ao chegar no fim. */
export function Reels({ first, cursor: c0, viewerId, place }: { first: PostView[]; cursor: string | null; viewerId: string; place: string }) {
  const [posts, setPosts] = useState(first);
  const [cursor, setCursor] = useState(c0);
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!cursor || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/videos?cursor=${encodeURIComponent(cursor)}`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { posts: PostView[]; cursor: string | null };
      setPosts((prev) => [...prev, ...data.posts.filter((p) => !prev.some((x) => x.id === p.id))]);
      setCursor(data.cursor);
    } catch { setCursor(null); } finally { setBusy(false); }
  }, [cursor, busy]);

  useEffect(() => {
    const el = end.current;
    if (!el || !cursor || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) void load(); }, { rootMargin: '150% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, load]);

  return (
    <div className="reels" data-testid="reels">
      {posts.map((p) => <Reel key={p.id} post={p} viewerId={viewerId} place={place} sound={sound} onSound={() => setSound(!sound)} />)}
      <div ref={end} className="reel-end" data-testid={cursor ? 'reels-more' : 'reels-end'}>{cursor ? (busy ? 'Carregando…' : '') : 'Você viu todos os vídeos por agora.'}</div>
    </div>
  );
}
