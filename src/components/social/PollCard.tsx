'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { votePoll } from '@/app/comunidades/actions';
import type { PostPoll } from '@/lib/posts-shared';

const until = (d: string) => new Date(d).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', timeZone: 'America/Campo_Grande' });

/** Enquete de grupo: quem participa vota (e pode trocar); os números aparecem depois do voto ou quando termina. */
export function PollCard({ postId, poll }: { postId: string; poll: PostPoll }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const showResults = poll.options.some((o) => o.votes !== null);
  return (
    <div className="mx-4 mt-3 space-y-2 rounded-2xl border border-line p-3" data-testid="poll">
      <p className="font-semibold text-stone-900">{poll.question}</p>
      <ul className="space-y-2">
        {poll.options.map((o) => {
          const pct = showResults && poll.total ? Math.round(((o.votes ?? 0) / poll.total) * 100) : 0;
          const mine = poll.myVote === o.id;
          return (
            <li key={o.id}>
              <button type="button" disabled={!poll.canVote || pending} aria-pressed={mine} data-testid="poll-option"
                className={`relative flex min-h-11 w-full items-center justify-between overflow-hidden rounded-xl border px-3 text-left ${mine ? 'border-brand-700' : 'border-line'} disabled:cursor-default`}
                onClick={() => start(async () => { const r = await votePoll(postId, o.id); if (r.ok) { setErr(null); router.refresh(); } else setErr(r.message ?? 'Não foi possível votar agora.'); })}>
                {showResults && <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-sage" style={{ width: `${pct}%` }} />}
                <span className="relative">{o.label}{mine ? ' ✓' : ''}</span>
                {showResults && <span className="relative text-sm font-semibold text-stone-700" data-testid="poll-pct">{pct}%</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-stone-600" data-testid="poll-meta">
        {poll.total === 1 ? '1 voto' : `${poll.total} votos`} · {poll.closed ? 'Enquete encerrada' : `Aberta até ${until(poll.closesAt)}`}
        {!poll.closed && !showResults && poll.canVote ? ' · vote para ver o resultado' : ''}
        {!poll.closed && !poll.canVote ? ' · só quem participa do grupo vota' : ''}
      </p>
      {err && <p role="alert" className="text-sm text-red-800">{err}</p>}
    </div>
  );
}
