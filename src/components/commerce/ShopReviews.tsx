'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Avatar } from '@/components/Avatar';
import { deleteMyShopReview, replyShopReview, reportShopReview, writeShopReview } from '@/app/comercio/actions';
import type { ShopReview } from '@/lib/commerce';

const when = (d: string) => new Date(d).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Campo_Grande' });
const REASONS: Record<string, string> = { falsa: 'Falsa', ofensiva: 'Ofensiva', spam: 'Propaganda', outro: 'Outro motivo' };
const Stars = ({ n }: { n: number }) => <span aria-label={`${n} de 5 estrelas`} className="text-hoje-700">{'★'.repeat(n)}<span className="text-stone-300">{'★'.repeat(5 - n)}</span></span>;

function ReviewForm({ shopId, mine, onDone }: { shopId: string; mine?: ShopReview; onDone: () => void }) {
  const [rating, setRating] = useState(mine?.rating ?? 0);
  const [text, setText] = useState(mine?.body ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form className="space-y-3 rounded-2xl border border-line p-4" data-testid="review-form"
      onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await writeShopReview(shopId, rating, text.trim()); if (r.ok) onDone(); else setErr(r.message ?? 'Não foi possível agora.'); }); }}>
      <fieldset>
        <legend className="label">{mine ? 'Sua avaliação' : 'Avaliar a loja'}</legend>
        <div className="flex gap-1" role="radiogroup">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} ${n === 1 ? 'estrela' : 'estrelas'}`}
              className={`grid h-11 w-11 place-items-center rounded-full text-2xl ${n <= rating ? 'text-hoje-700' : 'text-stone-300'}`} onClick={() => setRating(n)}>★</button>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="rv-texto" className="label">Comentário (opcional)</label>
        <textarea id="rv-texto" className="input" rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Ex.: Bolo chegou no horário e estava ótimo." />
        <p className="hint">Seu nome e sua foto aparecem junto.</p>
      </div>
      {err && <p role="alert" className="text-sm text-red-800" data-testid="review-error">{err}</p>}
      <button type="submit" className="btn-primary min-h-11 px-4" disabled={pending || !rating}>{pending ? 'Publicando…' : mine ? 'Salvar' : 'Publicar avaliação'}</button>
    </form>
  );
}

function ReviewItem({ r, shopId, owner }: { r: ShopReview; shopId: string; owner: boolean }) {
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState(r.reply ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [, start] = useTransition();
  const profile = `/pessoa/${r.authorId}`;
  return (
    <li className="space-y-2 py-4" data-testid="review-item" data-status={r.status}>
      <div className="flex items-center gap-3">
        <Link href={profile}><Avatar src={r.authorPhoto} name={r.authorName} size={40} round /></Link>
        <div className="min-w-0">
          <Link href={profile} className="font-semibold text-stone-900 hover:underline" data-testid="review-author">{r.authorName}</Link>
          <p className="text-sm text-stone-600"><Stars n={r.rating} /> · {when(r.createdAt)}</p>
        </div>
      </div>
      {r.status === 'em_analise' && <p className="text-sm font-semibold text-stone-600">Em análise pela equipe.</p>}
      {r.body && <p className="whitespace-pre-line text-stone-800" data-testid="review-body">{r.body}</p>}
      {r.reply && !replying && (
        <div className="ml-4 rounded-xl bg-paper p-3 text-sm" data-testid="review-reply">
          <p className="font-semibold text-stone-900">Resposta da loja</p>
          <p className="whitespace-pre-line text-stone-800">{r.reply}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2 text-sm">
        {owner && r.status === 'visivel' && !replying && (
          <button type="button" className="btn-ghost min-h-10 px-3" data-testid="review-reply-open" onClick={() => setReplying(true)}>{r.reply ? 'Editar resposta' : 'Responder'}</button>
        )}
        {r.mine && !editing && (
          <>
            <button type="button" className="btn-ghost min-h-10 px-3" onClick={() => setEditing(true)}>Editar</button>
            <button type="button" className="btn-ghost min-h-10 px-3 text-red-800" data-testid="review-delete"
              onClick={() => start(async () => { const res = await deleteMyShopReview(shopId); if (res.ok) router.refresh(); })}>Apagar</button>
          </>
        )}
        {!r.mine && r.status === 'visivel' && !note && (
          <details>
            <summary className="btn-ghost min-h-10 cursor-pointer px-3 text-stone-600" data-testid="review-report">Denunciar</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {Object.entries(REASONS).map(([k, l]) => (
                <button key={k} type="button" className="btn-outline min-h-10 px-3" data-testid={`review-report-${k}`}
                  onClick={() => start(async () => { const res = await reportShopReview(r.id, k); setNote(res.message ?? null); })}>{l}</button>
              ))}
            </div>
          </details>
        )}
      </div>
      {replying && (
        <form className="ml-4 space-y-2" data-testid="review-reply-form"
          onSubmit={(e) => { e.preventDefault(); start(async () => { const res = await replyShopReview(r.id, reply); if (res.ok) { setReplying(false); router.refresh(); } else setErr(res.message ?? 'Não foi possível agora.'); }); }}>
          <label htmlFor={`rp-${r.id}`} className="label">Sua resposta</label>
          <textarea id={`rp-${r.id}`} className="input" rows={2} maxLength={500} value={reply} onChange={(e) => setReply(e.target.value)} />
          {err && <p role="alert" className="text-sm text-red-800">{err}</p>}
          <div className="flex gap-2">
            <button type="submit" className="btn-primary min-h-10 px-4">Responder</button>
            <button type="button" className="btn-ghost min-h-10 px-3" onClick={() => setReplying(false)}>Cancelar</button>
          </div>
        </form>
      )}
      {note && <p role="status" className="text-sm text-stone-700" data-testid="review-report-msg">{note}</p>}
      {editing && r.mine && <ReviewForm shopId={shopId} mine={r} onDone={() => { setEditing(false); router.refresh(); }} />}
    </li>
  );
}

/** Aba Avaliações da loja: média, estrelas e comentários identificados; a dona responde; todos denunciam. */
export function ShopReviews({ shopId, items, average, total, owner, canReview }: {
  shopId: string; items: ShopReview[]; average: number | null; total: number; owner: boolean; canReview: boolean;
}) {
  const router = useRouter();
  const mine = items.find((r) => r.mine);
  return (
    <section aria-labelledby="shop-rv" className="space-y-3 p-4 sm:p-5" data-testid="shop-reviews">
      <h2 id="shop-rv" className="sr-only">Avaliações</h2>
      {total > 0 && (
        <p className="text-lg font-semibold text-stone-900" data-testid="shop-rating">
          {average?.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} <Stars n={Math.round(average ?? 0)} /> · {total === 1 ? '1 avaliação' : `${total} avaliações`}
        </p>
      )}
      {!owner && !mine && canReview && <ReviewForm shopId={shopId} onDone={() => router.refresh()} />}
      {items.length > 0
        ? <ul className="divide-y divide-line">{items.map((r) => <ReviewItem key={`${r.id}-${r.reply ?? ''}-${r.rating}-${r.body ?? ''}`} r={r} shopId={shopId} owner={owner} />)}</ul>
        : <p className="text-stone-600">{owner ? 'Ainda sem avaliações. Peça para seus clientes avaliarem aqui.' : 'Ainda sem avaliações.'}</p>}
    </section>
  );
}
