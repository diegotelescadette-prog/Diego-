import Link from 'next/link';
import type { Metadata } from 'next';
import { LEVELS, POINT_RULES } from '@/lib/points-shared';

export const metadata: Metadata = { title: 'Pontos' };

/** Como os prestadores ganham pontos: mostrar o serviço feito, com clientes reais confirmando. */
export default function Pontos() {
  return (
    <article className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">Como funcionam os pontos</h1>
      <p className="text-stone-700">Os pontos mostram quem trabalha de verdade e mostra o resultado. Eles aparecem no perfil e nos resultados da busca, e quem tem mais pontos aparece antes, entre os que atendem no mesmo dia. Os pontos não valem dinheiro e não podem ser comprados.</p>
      <section className="card p-5" aria-labelledby="ganhar">
        <h2 id="ganhar" className="text-lg font-bold">Como ganhar</h2>
        <ul className="mt-2 space-y-2" data-testid="point-rules">
          {POINT_RULES.map((r) => (
            <li key={r.rule} className="flex flex-wrap justify-between gap-2 border-t border-stone-100 pt-2">
              <span>{r.label}</span><span className="font-semibold">{r.value}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="card p-5" aria-labelledby="niveis">
        <h2 id="niveis" className="text-lg font-bold">Níveis</h2>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {LEVELS.map((l) => <li key={l.name} className="rounded-xl bg-brand-50 p-3 text-brand-900"><strong>{l.name}</strong>: a partir de {l.min} pontos</li>)}
        </ul>
      </section>
      <section className="card p-5" aria-labelledby="seguro">
        <h2 id="seguro" className="text-lg font-bold">Por que dá para confiar</h2>
        <ul className="mt-2 list-inside list-disc space-y-1 text-stone-800">
          <li>Só conta publicação de trabalho com foto ou vídeo, e no máximo duas por dia.</li>
          <li>A confirmação vem do próprio cliente marcado, pelo pedido no app ou pelo link que o prestador mandou para ele.</li>
          <li>Reações e indicações do próprio prestador não contam.</li>
          <li>Publicação removida pela moderação deixa de contar, e denúncia confirmada tira pontos.</li>
        </ul>
      </section>
      <p className="text-stone-700">O pagamento é combinado direto entre cliente e prestador. Pague só depois do serviço feito. <Link className="font-semibold text-brand-700 underline" href="/buscar">Buscar prestadores</Link></p>
    </article>
  );
}
