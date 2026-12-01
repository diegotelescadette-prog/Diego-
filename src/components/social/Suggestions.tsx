import Link from 'next/link';
import { Avatar } from '@/components/Avatar';
import { connectionAction, dismissSuggestion } from '@/app/pessoa/actions';
import type { SuggestedPerson } from '@/lib/discover';

/**
 * "Pessoas que você talvez conheça" (V5, Fase 5): foto, nome público, frase profissional e o motivo,
 * com Conectar e "Agora não". Nada de telefone ou e-mail.
 */
export function Suggestions({ people, compact = false }: { people: SuggestedPerson[]; compact?: boolean }) {
  if (!people.length) return null;
  return (
    <ul className={compact ? 'sugg-row' : 'grid gap-2 sm:grid-cols-2'}>
      {people.map((p) => (
        <li key={p.id} className={`card flex ${compact ? 'sugg-card flex-col items-center text-center' : 'flex-wrap items-center'} gap-3 p-3`} data-testid="sugestao">
          <Link href={`/pessoa/${p.id}`} className={`flex min-w-0 ${compact ? 'flex-col items-center' : 'flex-1 basis-60 items-center'} gap-3`}>
            <Avatar src={p.photo} name={p.name} size={compact ? 64 : 48} round />
            <span className="min-w-0">
              <span className="block truncate font-semibold text-stone-900">{p.name}</span>
              {p.headline && <span className="block truncate text-sm text-stone-700">{p.headline}</span>}
              <span className="block text-sm text-brand-700" data-testid="sugestao-motivo">{p.reason}</span>
            </span>
          </Link>
          <div className={`flex gap-2 ${compact ? 'w-full justify-center' : 'ml-auto'}`}>
            <form action={connectionAction}>
              <input type="hidden" name="pessoa" value={p.id} /><input type="hidden" name="voltar" value="/rede" />
              <button name="op" value="conectar" className="btn-primary min-h-11 px-4" data-testid="sugestao-conectar">Conectar</button>
            </form>
            <form action={dismissSuggestion}>
              <input type="hidden" name="pessoa" value={p.id} /><input type="hidden" name="voltar" value="/rede" />
              <button className="btn-ghost min-h-11 whitespace-nowrap px-3" aria-label={`Agora não: ${p.name}`} data-testid="sugestao-dispensar">Agora não</button>
            </form>
          </div>
        </li>
      ))}
    </ul>
  );
}
