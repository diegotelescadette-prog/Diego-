'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Avatar } from '@/components/Avatar';
import { addToHighlight, deleteStory, markSeen, removeFromHighlight, reactStory, replyStory, reportStory, storyViewers, type StoryViewer as Viewer } from '@/app/momentos/actions';
import { POST_REPORT_REASON, REACTIONS, timeAgo, type ReactionKind } from '@/lib/posts-shared';
import { STORY_LIMITS } from '@/lib/stories-shared';
import type { StoryGroup } from '@/lib/stories';

/** Mostra os momentos um a um: barra de progresso, toque à esquerda volta e à direita avança; foto passa sozinha. */
export function StoryViewer({ group, views, start, nextHref, loggedIn, highlight, myHighlights = [] }: {
  group: StoryGroup; views: Record<string, number>; start: number; nextHref: string; loggedIn: boolean;
  /** Abrindo um Destaque do perfil: sem "visto", reações e respostas; a dona pode tirar o momento dele. */
  highlight?: { id: string; title: string };
  /** Destaques da própria conta, para guardar o momento. */
  myHighlights?: { id: string; title: string }[];
}) {
  const router = useRouter();
  const [i, setI] = useState(start);
  const [paused, setPaused] = useState(false);
  const [menu, setMenu] = useState<'report' | 'delete' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const [sound, setSound] = useState(false);
  const [reacted, setReacted] = useState<Record<string, ReactionKind | null>>(() => Object.fromEntries(group.items.map((it) => [it.id, it.myReaction])));
  const [reply, setReply] = useState('');
  const [typing, setTyping] = useState(false);
  const [viewers, setViewers] = useState<Viewer[] | null>(null);
  const [hlPick, setHlPick] = useState<string>(myHighlights[0]?.id ?? '');
  const [hlTitle, setHlTitle] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const item = group.items[i];
  const hold = paused || !!menu || typing || viewers !== null;
  const profile = group.slug ? `/p/${group.slug}` : null;

  function next() { if (i < group.items.length - 1) setI(i + 1); else router.push(nextHref); }
  function prev() { if (i > 0) setI(i - 1); }

  useEffect(() => { if (loggedIn && !group.mine && !item.seen && !highlight) void markSeen(item.id); }, [item, loggedIn, group.mine, highlight]);
  useEffect(() => {
    if (item.kind !== 'foto' || hold) return;
    const t = setTimeout(next, STORY_LIMITS.photoSeconds * 1000);
    return () => clearTimeout(t);
  }, [i, hold]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setViewers(null); setNote(null); }, [i]);
  // O React não aplica `muted` no primeiro desenho: o som fica desligado até a pessoa pedir.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !sound;
    if (hold) v.pause(); else void v.play().catch(() => {});
  }, [i, sound, hold]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (typing) return; if (e.key === 'ArrowRight') next(); if (e.key === 'ArrowLeft') prev(); if (e.key === 'Escape') router.push('/'); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  function remove() {
    run(async () => {
      const r = await deleteStory(item.id);
      if (!r.ok) { setNote(r.message ?? 'Não foi possível apagar.'); return; }
      if (group.items.length === 1) router.push('/'); else router.refresh();
    });
  }
  function react(r: ReactionKind) {
    if (!loggedIn) { router.push(`/entrar?motivo=momento&next=${encodeURIComponent(`/momentos/${group.authorId}`)}`); return; }
    const prev = reacted[item.id] ?? null;
    const nextR = prev === r ? null : r;
    setReacted({ ...reacted, [item.id]: nextR });
    run(async () => {
      const res = await reactStory(item.id, nextR);
      if (!res.ok) { setReacted((m) => ({ ...m, [item.id]: prev })); setNote(res.message ?? 'Não foi possível reagir.'); }
    });
  }
  function send(e: React.FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    run(async () => {
      const res = await replyStory(item.id, reply);
      setNote(res.message ?? null);
      if (res.ok) { setReply(''); setTyping(false); }
    });
  }
  function showViewers() {
    if (viewers) { setViewers(null); return; }
    run(async () => setViewers(await storyViewers(item.id)));
  }
  function keep() {
    run(async () => {
      const r = await addToHighlight(item.id, hlPick || null, hlTitle);
      setNote(r.message ?? null);
      if (r.ok) { setMenu(null); setHlTitle(''); router.refresh(); }
    });
  }
  function unkeep() {
    if (!highlight) return;
    run(async () => {
      const r = await removeFromHighlight(highlight.id, item.id);
      if (!r.ok) { setNote(r.message ?? 'Não foi possível tirar.'); return; }
      if (group.items.length === 1) router.push(nextHref); else router.refresh();
    });
  }
  function report(reason: string) {
    run(async () => { const r = await reportStory(item.id, reason); setNote(r.message ?? null); setMenu(null); });
  }

  return (
    <section className="story-view" aria-label={`Momentos de ${group.name}`} data-testid="story-viewer">
      <div className="story-bars" aria-hidden="true">
        {group.items.map((it, n) => (
          <span key={`${it.id}-${n === i}`} className={`story-bar${n < i ? ' done' : n === i ? ` now${hold || it.kind === 'video' ? ' paused' : ''}` : ''}`}
            style={n === i && it.kind === 'foto' ? { animationDuration: `${STORY_LIMITS.photoSeconds}s` } : undefined} />
        ))}
      </div>
      <header className="story-head">
        {profile ? <Link href={profile}><Avatar src={group.avatar} name={group.name} size={36} round /></Link> : <Avatar src={group.avatar} name={group.name} size={36} round />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{profile ? <Link href={profile} className="hover:underline">{group.name}</Link> : group.name}</p>
          {highlight && <p className="text-xs font-semibold" data-testid="highlight-title">Destaque: {highlight.title}</p>}
          <p className="text-xs opacity-80"><time dateTime={item.createdAt}>{timeAgo(item.createdAt)}</time> · {i + 1} de {group.items.length}{item.audience === 'conexoes' && <> · <span data-testid="story-audience">Só conexões</span></>}</p>
        </div>
        {item.kind === 'video' && (
          <button type="button" className="story-icon" aria-pressed={sound} aria-label={sound ? 'Tirar o som' : 'Ativar o som'} data-testid="story-sound"
            onClick={() => setSound(!sound)}>{sound ? '🔊' : '🔇'}</button>
        )}
        <button type="button" className="story-icon" aria-label={paused ? 'Continuar' : 'Pausar'} onClick={() => setPaused(!paused)}>{paused ? '▶' : 'II'}</button>
        <button type="button" className="story-icon" aria-label="Mais opções" aria-expanded={!!menu}
          onClick={() => setMenu(menu ? null : group.mine ? 'delete' : 'report')}>⋯</button>
        <Link href={highlight ? nextHref : '/'} className="story-icon" aria-label={highlight ? 'Fechar destaque' : 'Fechar momentos'}>✕</Link>
      </header>

      <div className="story-media">
        {item.kind === 'foto'
          // eslint-disable-next-line @next/next/no-img-element
          ? <img key={item.id} src={item.url} alt={item.caption || `Momento de ${group.name}`} />
          // eslint-disable-next-line jsx-a11y/media-has-caption
          : <video key={item.id} ref={videoRef} src={item.url} autoPlay muted={!sound} playsInline controls={false} onEnded={next} data-testid="story-video-el" aria-label={item.caption || `Vídeo de ${group.name}`}
              onClick={(e) => { const v = e.currentTarget; if (v.paused) void v.play(); else v.pause(); }} />}
        {item.overlayText && <p className={`story-overlay ov-${item.overlayStyle}`} data-testid="story-overlay">{item.overlayText}</p>}
        <button type="button" className="story-tap left" aria-label="Momento anterior" onClick={prev} disabled={i === 0} />
        <button type="button" className="story-tap right" aria-label="Próximo momento" onClick={next} />
      </div>

      {item.caption && <p className="story-caption">{item.caption}</p>}
      {group.mine && !highlight && (
        <button type="button" className="story-views" data-testid="story-views" aria-expanded={viewers !== null} onClick={showViewers}>
          Visto por {views[item.id] ?? 0} {(views[item.id] ?? 0) === 1 ? 'pessoa' : 'pessoas'}
        </button>
      )}
      {group.mine && viewers && (
        <div className="story-menu" data-testid="story-viewers">
          {viewers.length ? (
            <ul className="space-y-2">
              {viewers.map((v) => (
                <li key={v.id} className="flex items-center gap-2">
                  <Avatar src={v.photo} name={v.name} size={32} round />
                  <span className="min-w-0 flex-1 truncate">{v.name}</span>
                  {v.reaction && <span className="text-sm opacity-90">{REACTIONS.find((r) => r.key === v.reaction)?.label}</span>}
                </li>
              ))}
            </ul>
          ) : <p>Ninguém viu ainda.</p>}
        </div>
      )}
      {!group.mine && !highlight && (
        <div className="story-reply" data-testid="story-reply">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Reagir ao momento">
            {REACTIONS.map((r) => (
              <button key={r.key} type="button" className={`story-react${reacted[item.id] === r.key ? ' on' : ''}`} aria-pressed={reacted[item.id] === r.key}
                onClick={() => react(r.key)} disabled={pending} data-testid={`story-react-${r.key}`}>{r.label}</button>
            ))}
          </div>
          {loggedIn && (
            <form onSubmit={send} className="flex gap-2">
              <label htmlFor="story-reply-input" className="sr-only">Responder a {group.name}</label>
              <input id="story-reply-input" className="story-input" value={reply} maxLength={STORY_LIMITS.reply} placeholder={`Responder a ${group.name.split(' ')[0]}…`}
                onFocus={() => setTyping(true)} onBlur={() => setTyping(!!reply)} onChange={(e) => setReply(e.target.value)} />
              <button type="submit" className="story-send" disabled={pending || !reply.trim()}>Enviar</button>
            </form>
          )}
        </div>
      )}

      {menu === 'delete' && (
        <div className="story-menu">
          {highlight ? (
            <button type="button" className="btn-outline min-h-11 w-full" onClick={unkeep} disabled={pending} data-testid="highlight-remove">Tirar deste destaque</button>
          ) : (
            <div className="story-keep" data-testid="highlight-keep">
              <p className="font-semibold">Guardar nos Destaques do seu perfil</p>
              {myHighlights.length > 0 && (
                <>
                  <label htmlFor="hl-pick" className="sr-only">Destaque</label>
                  <select id="hl-pick" className="input" value={hlPick} onChange={(e) => setHlPick(e.target.value)}>
                    {myHighlights.map((h) => <option key={h.id} value={h.id}>{h.title}</option>)}
                    <option value="">Novo destaque…</option>
                  </select>
                </>
              )}
              {(!myHighlights.length || !hlPick) && (
                <>
                  <label htmlFor="hl-title" className="sr-only">Nome do novo destaque</label>
                  <input id="hl-title" className="input" value={hlTitle} maxLength={30} placeholder="Nome do destaque, ex.: Obras" onChange={(e) => setHlTitle(e.target.value)} />
                </>
              )}
              <button type="button" className="btn-outline min-h-11 w-full" onClick={keep} disabled={pending} data-testid="highlight-save">Guardar</button>
            </div>
          )}
          {!highlight && <button type="button" className="btn-outline min-h-11 w-full" onClick={remove} disabled={pending}>{pending ? 'Apagando…' : 'Apagar este momento'}</button>}
        </div>
      )}
      {menu === 'report' && (
        <div className="story-menu" role="group" aria-label="Denunciar momento">
          {loggedIn ? Object.entries(POST_REPORT_REASON).map(([k, label]) => (
            <button key={k} type="button" className="btn-outline min-h-11 w-full" onClick={() => report(k)} disabled={pending}>{label}</button>
          )) : <Link href={`/entrar?motivo=denuncia&next=${encodeURIComponent(`/momentos/${group.authorId}`)}`} className="btn-outline min-h-11 w-full">Entre para denunciar</Link>}
        </div>
      )}
      {note && <p role="status" className="story-caption">{note}</p>}
    </section>
  );
}
