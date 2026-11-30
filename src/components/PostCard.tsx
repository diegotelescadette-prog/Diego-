'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Avatar } from './Avatar';
import { Glyph, WhatsAppIcon } from './CategoryIcon';

const THUMB = 'M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.5 2.5V9h5a2 2 0 0 1 2 2.3l-1.2 6.5A2 2 0 0 1 17.3 20H7';
const BUBBLE = 'M4 5h16v11H9l-5 4z';
const BOOKMARK = 'M6 3h12v18l-6-4-6 4z';
const SHARE = 'M7 17L17 7M9 7h8v8';
import { PostGallery } from './PostGallery';
import { useWhatsApp } from './useWhatsApp';
import { deletePost, setReaction, toggleFound, toggleSave } from '@/app/comunidade/actions';
import { fullDate, KIND_LABEL, REACTIONS, reactionSummary, timeAgo, type PostView, type ReactionKind } from '@/lib/posts-shared';
import { badgeTexts } from '@/lib/verification';
import { priceText } from '@/lib/commerce-shared';

const KIND_CLASS = { dia_a_dia: 'kind-dia', trabalho: 'kind-trabalho', divulgacao: 'kind-divulgacao', pedido: 'kind-pedido' } as const;

/** Volta para a tela atual depois do login (mantém filtros e a publicação). */
const here = () => (typeof window === 'undefined' ? '/' : window.location.pathname + window.location.search);

/** Publicação da comunidade: trabalho, divulgação ou pedido de indicação, com Útil, Comentar, Salvar, Compartilhar e WhatsApp. */
export function PostCard({ post, viewerId, message, detail = false }: {
  post: PostView; viewerId: string | null; message: string; detail?: boolean;
}) {
  const router = useRouter();
  const profile = post.author.slug ? `/p/${post.author.slug}` : `/pessoa/${post.author.id}`;
  const page = `/comunidade/${post.id}`;
  const mine = viewerId === post.author.id;
  const pro = post.author.isProvider;
  const { open: whatsapp, busy, err } = useWhatsApp(post.author.id, page, !!viewerId, message);
  const [react, setReact] = useState<{ mine: ReactionKind | null; counts: Partial<Record<ReactionKind, number>> }>({ mine: post.myReaction, counts: post.reactionCounts });
  const [picker, setPicker] = useState(false);
  const [saved, setSaved] = useState(post.saved);
  const [found, setFound] = useState(post.found);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const photos = post.media.filter((m) => m.kind === 'foto');
  const video = post.media.find((m) => m.kind === 'video');
  const subject = post.service ?? post.category;

  function needLogin(motivo: string) {
    router.push(`/entrar?motivo=${motivo}&next=${encodeURIComponent(here())}`);
  }
  /** Escolhe a reação; tocar na que já está marcada tira. O botão principal usa "Valeu". */
  function choose(r: ReactionKind) {
    if (!viewerId) return needLogin('util');
    const prev = react;
    const next = prev.mine === r ? null : r;
    const counts = { ...prev.counts };
    if (prev.mine) counts[prev.mine] = Math.max(0, (counts[prev.mine] ?? 1) - 1);
    if (next) counts[next] = (counts[next] ?? 0) + 1;
    setReact({ mine: next, counts });
    setPicker(false);
    start(async () => { const res = await setReaction(post.id, next); if (!res.ok) setReact(prev); });
  }
  function save() {
    if (!viewerId) return needLogin('salvar');
    const next = !saved;
    setSaved(next);
    start(async () => {
      const r = await toggleSave(post.id, next);
      if (!r.ok) setSaved(!next); else setNote(next ? 'Salvo em Favoritos.' : 'Tirado dos salvos.');
    });
  }
  function markFound() {
    const next = !found;
    setFound(next);
    start(async () => { const r = await toggleFound(post.id, next); if (!r.ok) setFound(!next); else router.refresh(); });
  }
  async function share() {
    const url = `${window.location.origin}${page}`;
    const title = pro || post.kind === 'dia_a_dia' ? `${KIND_LABEL[post.kind]} de ${post.author.name}` : `Pedido de indicação: ${subject ?? 'serviço'}`;
    try {
      if (navigator.share) { await navigator.share({ title, url }); return; }
      await navigator.clipboard.writeText(url);
      setNote('Link copiado.');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setNote(`Copie o link: ${url}`);
    }
  }
  function remove() {
    start(async () => {
      const r = await deletePost(post.id);
      if (r.ok) { if (detail) router.push('/'); else router.refresh(); }
    });
  }

  return (
    <article className="post" data-testid="post" data-post-id={post.id} data-kind={post.kind} aria-labelledby={`pt-${post.id}`}>
      <header className="flex items-center gap-3 px-4 pt-4">
        {profile
          ? <Link href={profile} tabIndex={-1} aria-hidden="true"><Avatar src={post.author.avatar} name={post.author.name} size={44} round /></Link>
          : <Avatar src={post.author.avatar} name={post.author.name} size={44} round />}
        <div className="min-w-0 flex-1">
          <h3 id={`pt-${post.id}`} className="truncate font-bold leading-tight">
            {profile ? <Link href={profile} className="hover:underline">{post.author.name}</Link> : post.author.name}
          </h3>
          <p className="truncate text-sm text-stone-600">
            <Link href={page} className="hover:underline"><time dateTime={post.createdAt} title={fullDate(post.createdAt)}>{timeAgo(post.createdAt)}</time></Link>
            {post.editedAt && <> · editado</>}
            {post.author.area && <> · {post.author.area}</>}
            {post.audience === 'conexoes' && <> · <span data-testid="post-audience">Só conexões</span></>}
          </p>
        </div>
        {post.author.availableToday && <span className="today-badge"><span className="dot" />Atende hoje</span>}
        <div className="relative">
          <button type="button" className="grid h-11 w-11 place-items-center rounded-full text-xl text-stone-600 hover:bg-stone-100"
            aria-label="Mais opções da publicação" aria-expanded={menu} onClick={() => { setMenu(!menu); setConfirm(false); }}>⋯</button>
          {menu && (
            <div className="absolute right-0 z-20 mt-1 w-60 rounded-xl border border-stone-200 bg-surface p-1 shadow-lg">
              {mine && <Link href={`${page}/editar`} className="block rounded-lg px-3 py-2 hover:bg-stone-50">Editar publicação</Link>}
              <button type="button" className="w-full rounded-lg px-3 py-2 text-left hover:bg-stone-50" onClick={() => { setMenu(false); void share(); }}>Copiar ou compartilhar link</button>
              {mine ? (
                confirm ? (
                  <button type="button" className="w-full rounded-lg px-3 py-2 text-left font-semibold text-red-700 hover:bg-red-50" onClick={remove} disabled={pending}>
                    {pending ? 'Apagando…' : 'Confirmar: apagar'}
                  </button>
                ) : (
                  <button type="button" className="w-full rounded-lg px-3 py-2 text-left hover:bg-stone-50" onClick={() => setConfirm(true)}>Apagar publicação</button>
                )
              ) : (
                <Link href={`${page}#denunciar`} className="block rounded-lg px-3 py-2 hover:bg-stone-50">Denunciar publicação</Link>
              )}
              {profile && <Link href={profile} className="block rounded-lg px-3 py-2 hover:bg-stone-50">Ver perfil de {post.author.name}</Link>}
            </div>
          )}
        </div>
      </header>
      {pro && badgeTexts(post.author.badges).filter((b) => b.key !== 'exp').length > 0 && (
        <p className="mt-2 flex flex-wrap gap-x-3 px-4 text-xs font-semibold text-oliva-800" data-testid="post-badges">
          {badgeTexts(post.author.badges).filter((b) => b.key !== 'exp').map((b) => <span key={b.key} title={b.hint}>✓ {b.text}</span>)}
        </p>
      )}
      {pro && post.kind === 'trabalho' && post.author.level && post.author.level !== 'Iniciante' && (
        <p className="mt-1 px-4"><a href="/pontos" className="inline-flex rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-900" data-testid="post-level">Nível {post.author.level}</a></p>
      )}

      <p className="flex flex-wrap items-center gap-2 px-4 pt-3 text-sm">
        <span className={`kind-tag ${KIND_CLASS[post.kind]}`}>{KIND_LABEL[post.kind]}</span>
        {post.proof && (
          <span className="proof-tag" data-testid="proof" title="Serviço contratado e concluído pelo Próximo">
            Feito pelo Próximo{post.proof.rating ? ` · nota ${post.proof.rating}` : ''}
          </span>
        )}
        {subject && <span className="font-semibold text-stone-800">{subject}</span>}
        {post.neighborhood && post.kind !== 'pedido' && <span className="text-stone-600">· Bairro {post.neighborhood}</span>}
        {post.price && <span className="price-tag">{post.price}</span>}
        {post.kind === 'pedido' && found && <span className="found-tag" data-testid="found">✓ Indicação encontrada</span>}
      </p>

      {post.body && <p className={`post-body px-4 pt-2${detail ? '' : ' clamp'}`}>{post.body}</p>}
      {!detail && post.body.length > 300 && <Link href={page} className="px-4 text-sm font-semibold text-brand-700 hover:underline">Ver mais</Link>}

      {video && (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video src={video.url} controls playsInline preload="metadata" className="mt-3 max-h-[70vh] w-full bg-black" aria-label={`Vídeo de ${post.author.name}`} />
      )}
      {photos.length > 0 && <PostGallery photos={photos} author={post.author.name} all={detail} />}

      {post.product && (
        <Link href={`/comercio/produto/${post.product.id}`} className="post-product mx-4 mt-3 flex items-center gap-3 rounded-xl border border-line bg-surface p-3 hover:border-brand-300" data-testid="post-product">
          {post.product.cover
            ? <img src={post.product.cover} alt="" loading="lazy" decoding="async" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
            : <span className="h-16 w-16 shrink-0 rounded-lg bg-stone-100" aria-hidden="true" />}
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 font-semibold text-stone-900">{post.product.title}</span>
            <span className="block text-sm text-stone-700">{priceText(post.product.priceCents)} · {post.product.shop}{post.product.available ? '' : ' · esgotado'}</span>
          </span>
          <span className="shrink-0 text-sm font-semibold text-brand-700">Ver na loja</span>
        </Link>
      )}
      {post.clientReview?.status === 'confirmado' && (
        <div className="client-review mx-4 mt-3" data-testid="client-review">
          <p className="font-semibold text-stone-900">
            Serviço para {post.clientReview.name}
            <span className="ml-2 text-oliva-800" aria-label={`Nota ${post.clientReview.rating} de 5`}>{'★'.repeat(post.clientReview.rating ?? 0)}{'☆'.repeat(5 - (post.clientReview.rating ?? 0))} {post.clientReview.rating} de 5</span>
          </p>
          {post.clientReview.comment && <p className="mt-1 text-stone-700">“{post.clientReview.comment}”</p>}
          <p className="mt-1 text-xs text-stone-600">Avaliação de quem recebeu o serviço</p>
        </div>
      )}
      {mine && post.kind === 'trabalho' && post.clientReview?.status !== 'confirmado' && (
        <div className="px-4 pt-3">
          <Link href={`${page}/marcar`} className="btn-outline min-h-10 w-full px-3 text-sm" data-testid="tag-client">
            {post.clientReview?.status === 'pendente' ? `Aguardando ${post.clientReview.name === 'Cliente' ? 'o cliente' : post.clientReview.name} avaliar` : 'Marcar o cliente deste trabalho'}
          </Link>
        </div>
      )}

      {mine && post.kind === 'pedido' && (
        <div className="px-4 pt-3">
          <button type="button" className={`btn-outline min-h-10 w-full px-3 text-sm${found ? ' border-hoje-500 text-hoje-700' : ''}`} aria-pressed={found} onClick={markFound} disabled={pending}>
            {found ? '✓ Indicação encontrada (desmarcar)' : 'Marcar: indicação encontrada'}
          </button>
        </div>
      )}

      <div className="flex items-center justify-between px-4 pt-3 text-sm text-stone-600">
        <span data-testid="useful-count">{reactionSummary(react.counts)}</span>
        {post.comments > 0 && <Link href={`${page}#comentarios`} className="hover:underline">{post.comments === 1 ? '1 comentário' : `${post.comments} comentários`}</Link>}
      </div>
      <div className="post-row">
        <button type="button" className={`post-act${react.mine ? ' on' : ''}`} aria-pressed={!!react.mine} data-testid="react-main"
          onClick={() => choose(react.mine ?? 'valeu')}><Glyph d={THUMB} size={18} /> {REACTIONS.find((r) => r.key === react.mine)?.label ?? 'Valeu'}</button>
        <button type="button" className={`post-act flex-none! px-2${picker ? ' on' : ''}`} aria-expanded={picker} aria-label="Escolher outra reação" data-testid="react-more"
          onClick={() => (viewerId ? setPicker(!picker) : needLogin('util'))}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        <Link href={`${page}#comentar`} className="post-act"><Glyph d={BUBBLE} size={18} /> {post.kind === 'pedido' ? 'Indicar' : 'Comentar'}</Link>
        <button type="button" className={`post-act${saved ? ' on' : ''}`} aria-pressed={saved} onClick={save}><Glyph d={BOOKMARK} size={18} /> {saved ? 'Salvo' : 'Salvar'}</button>
        <button type="button" className="post-act" onClick={share} aria-label="Compartilhar publicação"><Glyph d={SHARE} size={18} /> <span className="hidden sm:inline">Compartilhar</span></button>
      </div>
      {picker && (
        <div className="react-pick" role="group" aria-label="Reações" data-testid="react-pick">
          {REACTIONS.map((r) => (
            <button key={r.key} type="button" className="react-opt" aria-pressed={react.mine === r.key} onClick={() => choose(r.key)} disabled={pending}>{r.label}</button>
          ))}
        </div>
      )}
      {pro && !mine && post.kind !== 'dia_a_dia' && (
        <div className="grid grid-cols-2 gap-2 px-4 pb-3">
          {profile && <Link href={profile} className="btn-outline min-h-11 px-3 text-sm">Ver perfil</Link>}
          <button type="button" className="post-btn post-zap" onClick={whatsapp} disabled={busy}>
            <WhatsAppIcon size={18} /> {busy ? 'Abrindo…' : 'Chamar no WhatsApp'}
          </button>
        </div>
      )}
      {note && <p role="status" className="px-4 pb-2 text-sm text-stone-700">{note}</p>}
      {err && <p role="alert" className="px-4 pb-2 text-sm text-red-700">{err}</p>}
      {!detail && post.lastComment && (
        <Link href={`${page}#comentarios`} className="mx-4 mb-4 block rounded-2xl bg-stone-100 px-3 py-2 text-sm" data-testid="last-comment">
          <span className="font-bold">{post.lastComment.name}</span> {post.lastComment.body.length > 160 ? `${post.lastComment.body.slice(0, 160)}…` : post.lastComment.body}
        </Link>
      )}
      {!detail && !post.lastComment && <div className="h-2" />}
    </article>
  );
}
