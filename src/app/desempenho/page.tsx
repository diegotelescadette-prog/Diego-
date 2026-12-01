import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getUser } from '@/lib/data';
import { getMyPerformance, type Metric, type MetricKey } from '@/lib/performance';
import { KIND_LABEL, type PostKind } from '@/lib/posts-shared';

export const metadata: Metadata = { title: 'Seu desempenho' };
export const dynamic = 'force-dynamic';

const LABEL: Record<MetricKey, string> = {
  visitas_perfil: 'Visitas ao perfil', visitas_loja: 'Visitas à loja', reacoes: 'Reações', comentarios: 'Comentários',
  compartilhamentos: 'Compartilhamentos', salvos: 'Salvos', seguidores: 'Novos seguidores', conexoes: 'Novas conexões', whatsapp: 'Cliques no WhatsApp',
};

function change(m: Metric, days: number) {
  if (m.now === m.prev) return days === 30 ? 'igual aos 30 dias anteriores' : 'igual à semana anterior';
  const d = m.now - m.prev;
  return `${d > 0 ? '+' : '−'}${Math.abs(d)} em relação ${days === 30 ? 'aos 30 dias anteriores' : 'à semana anterior'}`;
}

/**
 * Seu desempenho (V5, Fase 5): visitas ao perfil e à loja, interações nas publicações, seguidores, conexões e cliques no
 * WhatsApp, nos últimos 7 ou 30 dias, comparando com o período anterior. Só números: nunca mostra quem visitou.
 */
export default async function Desempenho({ searchParams }: { searchParams: Promise<{ dias?: string }> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect('/entrar?next=/desempenho');
  const days = sp.dias === '30' ? 30 : 7;
  const perf = await getMyPerformance(days);
  if (!perf) redirect('/entrar?next=/desempenho');
  const keys: MetricKey[] = ['visitas_perfil', ...(perf.hasShop ? ['visitas_loja' as const] : []), 'reacoes', 'comentarios', 'compartilhamentos', 'salvos', 'seguidores', 'conexoes', 'whatsapp'];
  const total = keys.reduce((a, k) => a + perf.metrics[k].now, 0);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-3xl text-stone-900">Seu desempenho</h1>
        <p className="text-stone-600">Como as pessoas estão encontrando você e o seu trabalho no Próximo. Só números: quem visitou não aparece.</p>
      </header>
      <nav aria-label="Período" className="chips-row" data-testid="perf-periodo">
        <Link href="/desempenho" className="qchip" aria-current={days === 7 ? 'page' : undefined} scroll={false}>Últimos 7 dias</Link>
        <Link href="/desempenho?dias=30" className="qchip" aria-current={days === 30 ? 'page' : undefined} scroll={false}>Últimos 30 dias</Link>
      </nav>

      <section aria-labelledby="perf-n" data-testid="perf-metrics">
        <h2 id="perf-n" className="sr-only">Números</h2>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {keys.map((k) => (
            <li key={k} className="card p-4" data-testid={`perf-${k}`}>
              <p className="text-sm font-semibold text-stone-600">{LABEL[k]}</p>
              <p className="mt-1 text-3xl font-extrabold tabular-nums text-stone-900" data-testid="perf-value">{perf.metrics[k].now.toLocaleString('pt-BR')}</p>
              <p className="mt-1 text-xs text-stone-600">{change(perf.metrics[k], days)}</p>
            </li>
          ))}
        </ul>
      </section>

      {total === 0 && (
        <p className="card p-5 text-stone-700" data-testid="perf-dica">
          Ainda sem movimento neste período. Mostre um trabalho com foto, peça indicações e participe dos grupos do seu bairro: é assim que as pessoas encontram você.
          {' '}<Link href="/criar" className="font-semibold text-brand-700 underline">Criar publicação</Link>
        </p>
      )}

      {perf.top.length > 0 && (
        <section aria-labelledby="perf-top" className="space-y-2" data-testid="perf-top">
          <h2 id="perf-top" className="text-xl text-stone-900">Publicações que mais engajaram</h2>
          <ol className="space-y-2">
            {perf.top.map((t) => (
              <li key={t.id}>
                <Link href={`/comunidade/${t.id}`} className="card flex items-start gap-3 p-3 hover:border-brand-300" data-testid="perf-top-item">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-stone-600">{KIND_LABEL[t.kind as PostKind] ?? 'Publicação'}</span>
                    <span className="block text-stone-800">{t.body}{t.body.length >= 120 ? '…' : ''}</span>
                  </span>
                  <span className="shrink-0 text-right text-sm font-bold text-stone-900">{t.n === 1 ? '1 interação' : `${t.n} interações`}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
      <p className="text-sm text-stone-600">Visitas contam uma vez por pessoa por dia. As suas próprias visitas e as de quem você bloqueou não entram.</p>
    </div>
  );
}
