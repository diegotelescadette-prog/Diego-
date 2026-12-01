'use client';
import { useState, useTransition } from 'react';
import { endorseSkill } from '@/app/pessoa/actions';
import type { SkillEndorsement } from '@/lib/public-profile-shared';

/**
 * Aba Habilidades: cada habilidade com quantas pessoas confirmaram (e quais conexões de quem vê).
 * Conexões tocam em "Confirmar" para dizer que a pessoa sabe mesmo fazer aquilo.
 */
export function SkillsBoard({ userId, skills, canEndorse }: { userId: string; skills: SkillEndorsement[]; canEndorse: boolean }) {
  const [list, setList] = useState(skills);
  const [msg, setMsg] = useState<string | null>(null);
  const [, start] = useTransition();
  function toggle(s: SkillEndorsement) {
    const on = !s.mine;
    const patch = (mine: boolean, delta: number) => setList((l) => l.map((x) => (x.skill === s.skill ? { ...x, mine, total: x.total + delta } : x)));
    patch(on, on ? 1 : -1);
    start(async () => {
      const r = await endorseSkill(userId, s.skill, on);
      if (!r.ok) { patch(!on, on ? -1 : 1); setMsg(r.message ?? 'Não foi possível agora.'); }
    });
  }
  return (
    <section aria-labelledby="pf-hab" className="space-y-3 p-4 sm:p-5" data-testid="profile-skills">
      <h2 id="pf-hab" className="sr-only">Habilidades</h2>
      {canEndorse && <p className="text-sm text-stone-600">Conhece o trabalho desta pessoa? Confirme o que ela faz bem.</p>}
      <ul className="divide-y divide-line">
        {list.map((s) => (
          <li key={s.skill} className="flex min-h-12 items-center justify-between gap-3 py-2" data-testid="pro-skill-row">
            <span className="min-w-0">
              <span className="block font-semibold text-stone-900" data-testid="pro-skill">{s.skill}</span>
              {s.total > 0 && (
                <span className="block text-sm text-stone-600" data-testid="pro-skill-count">
                  {s.total === 1 ? '1 confirmação' : `${s.total} confirmações`}{s.names.length ? ` · ${s.names.join(', ')}` : ''}
                </span>
              )}
            </span>
            {canEndorse && (
              <button type="button" onClick={() => toggle(s)} aria-pressed={s.mine} data-testid="pro-skill-endorse"
                className={`${s.mine ? 'btn-primary' : 'btn-outline'} min-h-10 flex-none px-3 text-sm`}>
                {s.mine ? '✓ Confirmado' : 'Confirmar'}
              </button>
            )}
          </li>
        ))}
      </ul>
      {msg && <p role="alert" className="text-sm text-red-800">{msg}</p>}
    </section>
  );
}
