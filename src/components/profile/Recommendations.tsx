'use client';
import Link from 'next/link';
import { useActionState, useState, useTransition } from 'react';
import { Avatar } from '@/components/Avatar';
import { deleteMyRecommendation, reportRecommendation, setRecommendationHidden, writeRecommendation, type RecResult } from '@/app/pessoa/actions';
import { REC_LIMITS, REC_RELATION, REC_REPORT_REASON, type ProfileRecommendation, type RecRelation } from '@/lib/public-profile-shared';

const when = (d: string) => new Date(d).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Campo_Grande' });

function RecForm({ userId, name, relations, mine }: { userId: string; name: string; relations: RecRelation[]; mine?: ProfileRecommendation }) {
  const [state, action, pending] = useActionState<RecResult | undefined, FormData>(writeRecommendation, undefined);
  const [text, setText] = useState(mine?.body ?? '');
  if (state?.ok) return <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="rec-msg">{state.message}</p>;
  return (
    <form action={action} className="space-y-3 rounded-2xl border border-line p-4" data-testid="rec-form">
      <input type="hidden" name="pessoa" value={userId} />
      <p className="font-semibold text-stone-900">{mine ? 'Editar sua recomendação' : `Recomendar ${name}`}</p>
      <fieldset>
        <legend className="label">Como você conhece</legend>
        <div className="flex flex-wrap gap-2">
          {relations.map((r, i) => (
            <label key={r} className="qchip cursor-pointer has-[:checked]:border-ink has-[:checked]:bg-ink has-[:checked]:text-white">
              <input type="radio" name="relacao" value={r} defaultChecked={mine ? mine.relation === r : i === 0} className="sr-only" />{REC_RELATION[r]}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="rec-texto" className="label">Sua recomendação</label>
        <textarea id="rec-texto" name="texto" className="input" rows={4} maxLength={REC_LIMITS.max} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Ex.: Trabalhamos juntos 2 anos na padaria. Pontual, caprichosa e ótima com os clientes." />
        <p className="hint">{text.trim().length}/{REC_LIMITS.max}. Seu nome e sua foto aparecem junto. Escreva só o que você viu de verdade.</p>
      </div>
      {state?.message && <p role="alert" className="text-sm text-red-800" data-testid="rec-error">{state.message}</p>}
      <button type="submit" className="btn-primary min-h-11 px-4" disabled={pending}>{pending ? 'Publicando…' : mine ? 'Salvar' : 'Publicar recomendação'}</button>
    </form>
  );
}

function RecItem({ r, userId, owner }: { r: ProfileRecommendation; userId: string; owner: boolean }) {
  const [status, setStatus] = useState(r.status);
  const [gone, setGone] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [, start] = useTransition();
  if (gone) return null;
  const profile = `/pessoa/${r.authorId}`;
  return (
    <li className="space-y-2 py-4" data-testid="rec-item" data-status={status}>
      <div className="flex items-center gap-3">
        <Link href={profile}><Avatar src={r.authorPhoto} name={r.authorName} size={44} round /></Link>
        <div className="min-w-0">
          <Link href={profile} className="font-semibold text-stone-900 hover:underline" data-testid="rec-author">{r.authorName}</Link>
          <p className="text-sm text-stone-600">{REC_RELATION[r.relation]} · {when(r.createdAt)}{r.network && !r.mine ? ' · sua conexão' : ''}</p>
        </div>
      </div>
      {status === 'oculta' && <p className="text-sm font-semibold text-stone-600" data-testid="rec-hidden">Oculta: só você vê.</p>}
      {status === 'em_analise' && <p className="text-sm font-semibold text-stone-600">Em análise pela equipe.</p>}
      <p className="whitespace-pre-line text-stone-800" data-testid="rec-body">{r.body}</p>
      <div className="flex flex-wrap gap-2 text-sm">
        {owner && (status === 'visivel' || status === 'oculta') && (
          <button type="button" className="btn-ghost min-h-10 px-3" data-testid="rec-toggle-hidden"
            onClick={() => start(async () => { const h = status === 'visivel'; const res = await setRecommendationHidden(r.id, h, userId); if (res.ok) setStatus(h ? 'oculta' : 'visivel'); })}>
            {status === 'visivel' ? 'Ocultar do perfil' : 'Mostrar no perfil'}
          </button>
        )}
        {r.mine && !editing && (
          <>
            <button type="button" className="btn-ghost min-h-10 px-3" onClick={() => setEditing(true)}>Editar</button>
            <button type="button" className="btn-ghost min-h-10 px-3 text-red-800" data-testid="rec-delete"
              onClick={() => start(async () => { const res = await deleteMyRecommendation(userId); if (res.ok) setGone(true); })}>Apagar</button>
          </>
        )}
        {!r.mine && (status === 'visivel' || (owner && status === 'oculta')) && !note && (
          <details>
            <summary className="btn-ghost min-h-10 cursor-pointer px-3 text-stone-600" data-testid="rec-report">Denunciar</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {Object.entries(REC_REPORT_REASON).map(([k, l]) => (
                <button key={k} type="button" className="btn-outline min-h-10 px-3" data-testid={`rec-report-${k}`}
                  onClick={() => start(async () => { const res = await reportRecommendation(r.id, k); setNote(res.message ?? null); })}>{l}</button>
              ))}
            </div>
          </details>
        )}
      </div>
      {note && <p role="status" className="text-sm text-stone-700" data-testid="rec-report-msg">{note}</p>}
      {editing && r.mine && <RecForm userId={userId} name="" relations={[r.relation]} mine={r} />}
    </li>
  );
}

/**
 * Aba Recomendações: textos identificados (nome, foto, como conhece e quando), mais recentes primeiro.
 * Quem pode (conexão ou cliente confirmado) escreve a sua; a dona oculta; todos denunciam.
 */
export function Recommendations({ userId, name, recs, relations, owner }: {
  userId: string; name: string; recs: ProfileRecommendation[]; relations: RecRelation[]; owner: boolean;
}) {
  const mine = recs.find((r) => r.mine);
  return (
    <section aria-labelledby="pf-rec" className="space-y-3 p-4 sm:p-5" data-testid="profile-recommendations">
      <h2 id="pf-rec" className="sr-only">Recomendações</h2>
      {!owner && !mine && relations.length > 0 && <RecForm userId={userId} name={name} relations={relations} />}
      {recs.length > 0 ? (
        <ul className="divide-y divide-line">{recs.map((r) => <RecItem key={r.id} r={r} userId={userId} owner={owner} />)}</ul>
      ) : (
        <p className="text-stone-600">{owner ? 'Ainda sem recomendações. Peça para quem trabalhou com você ou foi seu cliente: elas aparecem aqui com o nome de quem escreveu.' : 'Ainda sem recomendações.'}</p>
      )}
      {!owner && !mine && relations.length === 0 && (
        <p className="text-sm text-stone-600" data-testid="rec-who-can">Recomendações são escritas por conexões e clientes que contrataram pelo app, para evitar avaliações falsas.</p>
      )}
    </section>
  );
}
