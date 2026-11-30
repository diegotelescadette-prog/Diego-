'use client';
import { useActionState } from 'react';
import { saveRecommendation } from '@/app/p/actions';
import { SubmitButton } from '@/components/SubmitButton';
import { NOTE_MAX, networkLabel, recommendedLabel, type Recommendations } from '@/lib/recommendations-shared';

/** Indicações no perfil do profissional: contagem, quem você conhece, recados e o botão de indicar. */
export function RecommendBlock({ providerId, name, back, rec, canRecommend }: {
  providerId: string; name: string; back: string; rec: Recommendations; canRecommend: boolean;
}) {
  const [state, action] = useActionState(saveRecommendation, undefined);
  const net = networkLabel(rec.network, rec.names);
  if (rec.total === 0 && !canRecommend) return null;
  return (
    <section aria-labelledby="ind-t" className="card space-y-3 p-4" data-testid="recommendations">
      <h2 id="ind-t" className="text-xl text-stone-900">Indicações</h2>
      {rec.total > 0 ? (
        <div className="space-y-1">
          <p className="font-semibold text-stone-900" data-testid="rec-total">{recommendedLabel(rec.total)}</p>
          {net && <p className="text-brand-700" data-testid="rec-network">{net}</p>}
        </div>
      ) : (
        <p className="text-stone-700">Ninguém indicou {name} ainda. Se você já foi atendido, sua indicação ajuda quem procura.</p>
      )}
      {rec.notes.length > 0 && (
        <ul className="space-y-2" data-testid="rec-notes">
          {rec.notes.map((n, i) => (
            <li key={i} className="rounded-xl bg-stone-50 p-3">
              <p className="text-stone-900">“{n.note}”</p>
              <p className="mt-1 text-sm text-stone-600">{n.name}{n.network ? ' · sua conexão' : ''}</p>
            </li>
          ))}
        </ul>
      )}
      {state?.message && (
        <p role={state.ok ? 'status' : 'alert'} className={`rounded-xl p-3 ${state.ok ? 'bg-sage text-stone-900' : 'bg-red-50 text-red-900'}`} data-testid="rec-msg">{state.message}</p>
      )}
      {canRecommend && (
        <details className="rounded-xl ring-1 ring-line">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 font-semibold text-brand-700" data-testid="rec-open">
            {rec.mine ? 'Você indicou. Trocar o recado ou retirar' : `Indicar ${name}`}
          </summary>
          <form action={action} className="space-y-3 p-3" data-testid="rec-form">
            <input type="hidden" name="provider_id" value={providerId} />
            <input type="hidden" name="back" value={back} />
            <div>
              <label htmlFor="rec-note" className="label">Recado <span className="font-normal text-stone-500">(opcional)</span></label>
              <textarea id="rec-note" name="note" className="input" rows={3} maxLength={NOTE_MAX} defaultValue={rec.my_note ?? ''}
                placeholder="Como foi o atendimento? Ex.: pontual, caprichoso, preço justo." />
              <p className="mt-1 text-sm text-stone-600">Seu nome aparece junto da indicação.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton className="btn-primary" name="op" value="indicar">{rec.mine ? 'Salvar recado' : 'Indicar'}</SubmitButton>
              {rec.mine && <SubmitButton className="btn-outline" name="op" value="remover">Retirar indicação</SubmitButton>}
            </div>
          </form>
        </details>
      )}
    </section>
  );
}
