import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Glyph } from '@/components/CategoryIcon';
import { Avatar } from '@/components/Avatar';
import { EventCard } from '@/components/events/EventCard';
import { FIRST_GOALS, NAV_ICONS, type FirstGoal } from '@/lib/nav';
import { getPilotCity, getUser } from '@/lib/data';
import { getEvents } from '@/lib/events';
import { getLatestJobs } from '@/lib/feed';
import { getNetworkRecommended } from '@/lib/recommendations';
import { networkLabel } from '@/lib/recommendations-shared';
import { getWeeklyHighlights } from '@/lib/points';
import { levelOf, pointsText } from '@/lib/points-shared';
import { getCommunities, KIND_COMMUNITY } from '@/lib/social';

export const metadata: Metadata = { title: 'Descobrir' };
export const dynamic = 'force-dynamic';

const SEARCH = 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4';
const SHIELD = 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5';
const BOLT = 'M13 2 4 14h7l-1 8 9-12h-7z';

/** Cor de cada módulo na grade (fundo suave e ícone, paleta Canteiro). */
const TILE_TONE: Record<FirstGoal, string> = {
  servico: 'mod-servicos', prestar: 'mod-servicos', emprego: 'mod-trabalho', vaga: 'mod-trabalho', comercio: 'mod-comercio', comunidade: 'mod-comunidade',
};
/** Uma linha de explicação por botão. */
const TILE_TEXT: Record<FirstGoal, string> = {
  servico: 'Profissional verificado perto de você',
  prestar: 'Seu painel de prestador e seus pedidos',
  emprego: 'Vagas e meu currículo',
  vaga: 'Publicar vaga e minhas vagas',
  comercio: 'Comprar perto de mim ou anunciar produto',
  comunidade: 'O dia a dia da cidade e os momentos',
};

/**
 * Descobrir (V5, versão inicial): tudo o que a cidade oferece num lugar só. Os seis botões e a busca de serviços
 * (que antes ficavam na Início), "Preciso para hoje", indicados pela rede, destaques da semana, palestras, vagas novas
 * e comunidades. Cada seção só aparece com conteúdo. A versão completa (pessoas, empresas, filtros por bairro) vem na Fase 4.
 */
export default async function Descobrir() {
  const user = await getUser();
  if (!user) redirect('/entrar?next=/descobrir');
  const city = await getPilotCity();
  const [week, picks, stars, jobs, communities] = await Promise.all([
    getEvents({ days: 7, limit: 3 }), getNetworkRecommended(6), getWeeklyHighlights(6), getLatestJobs(4), getCommunities(),
  ]);
  const groups = [...communities].sort((a, b) => b.posts_week - a.posts_week || b.members - a.members).slice(0, 4);

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="space-y-1">
        <h1 className="text-3xl text-stone-900">Descobrir {city.name}</h1>
        <p className="text-stone-600">Profissionais, vagas, comércio, eventos e comunidades perto de você.</p>
      </header>

      <form action="/buscar" method="get" role="search" data-testid="home-search" aria-label="Buscar serviço">
        <div className="home-search">
          <Glyph d={SEARCH} size={20} />
          <input name="q" aria-label="Buscar serviço ou profissional" placeholder="Buscar: chuveiro, diarista, chaveiro" enterKeyHint="search" />
          <input type="hidden" name="cidade" value={city.slug} />
          <button className="btn-primary min-h-10 px-4" type="submit">Buscar</button>
        </div>
      </form>

      <section aria-labelledby="grade-t">
        <h2 id="grade-t" className="sr-only">O que você quer fazer</h2>
        <ul className="home-grid" data-testid="home-grid">
          {FIRST_GOALS.map((g) => (
            <li key={g.key}>
              <Link href={g.href} className="home-tile" data-testid={`home-${g.key}`}>
                <span className={`ic ic-md ${TILE_TONE[g.key]}`} aria-hidden="true"><Glyph d={NAV_ICONS[g.icon]} size={22} /></span>
                <span className="serif text-lg leading-snug text-stone-900">{g.label}</span>
                <span className="text-sm text-stone-600">{TILE_TEXT[g.key]}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/hoje" className="btn-hoje mt-3 min-h-12 w-full px-4" data-testid="cta-hoje"><Glyph d={BOLT} size={18} />Preciso para hoje</Link>
        <Link href="/videos" className="card mt-3 flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-videos">
          <span className="ic ic-md mod-comunidade" aria-hidden="true"><Glyph d={NAV_ICONS.play} size={22} /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-stone-900">Vídeos</span>
            <span className="block text-sm text-stone-600">Trabalhos, comércio e o dia a dia da cidade, um vídeo por tela.</span>
          </span>
          <span aria-hidden="true" className="text-stone-400">›</span>
        </Link>
      </section>

      {picks.length > 0 && (
        <section aria-labelledby="ind-t" className="space-y-2" data-testid="home-indicados">
          <h2 id="ind-t" className="text-xl text-stone-900">Indicados pela sua rede</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {picks.map((r) => (
              <li key={r.id}>
                <Link href={`/p/${r.slug}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="home-indicado">
                  <Avatar src={r.photo} name={r.name} size={48} />
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{r.name}</span>
                    {r.service && <span className="block text-sm text-stone-600">{r.service}</span>}
                    <span className="block text-sm text-brand-700">{networkLabel(r.network, r.names)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {stars.length > 0 && (
        <section aria-labelledby="dest-t" className="space-y-2" data-testid="home-destaques">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="dest-t" className="text-xl text-stone-900">Destaques da semana</h2>
            <Link href="/pontos" className="text-sm font-semibold text-brand-700 hover:underline">Como funcionam os pontos</Link>
          </div>
          <p className="text-sm text-stone-600">Quem mais mostrou trabalho, foi indicado e bem avaliado nos últimos 7 dias.</p>
          <ol className="grid gap-2 sm:grid-cols-2">
            {stars.map((r, i) => (
              <li key={r.id}>
                <Link href={`/p/${r.slug}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="home-destaque">
                  <span className="w-6 shrink-0 text-center text-lg font-extrabold text-brand-700" aria-label={`${i + 1}º lugar`}>{i + 1}</span>
                  <Avatar src={r.photo} name={r.name} size={48} />
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{r.name}</span>
                    {r.service && <span className="block text-sm text-stone-600">{r.service}</span>}
                    <span className="block text-sm font-semibold text-brand-700" data-testid="destaque-pontos">+{pointsText(r.week)} na semana · {levelOf(r.total).name}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      {week.length > 0 && (
        <section aria-labelledby="pal-t" className="space-y-2" data-testid="home-eventos">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="pal-t" className="text-xl text-stone-900">Palestras esta semana</h2>
            <Link href="/eventos?semana=1" className="text-sm font-semibold text-brand-700 underline-offset-2 hover:underline">Ver todas</Link>
          </div>
          <ul className="space-y-2">{week.map((e) => <li key={e.id}><EventCard e={e} /></li>)}</ul>
        </section>
      )}

      {jobs.length > 0 && (
        <section aria-labelledby="vag-t" className="space-y-2" data-testid="descobrir-vagas">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="vag-t" className="text-xl text-stone-900">Vagas novas</h2>
            <Link href="/vagas" className="text-sm font-semibold text-brand-700 underline-offset-2 hover:underline">Ver todas</Link>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {jobs.map((j) => (
              <li key={j.id}>
                <Link href={`/vagas/${j.id}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-vaga">
                  <span className="ic ic-md mod-trabalho" aria-hidden="true"><Glyph d={NAV_ICONS.briefcase} size={20} /></span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{j.title}</span>
                    <span className="block text-sm text-stone-600">{j.company}{j.place ? ` · ${j.place}` : ''}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.length > 0 && (
        <section aria-labelledby="com-t" className="space-y-2" data-testid="descobrir-comunidades">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="com-t" className="text-xl text-stone-900">Comunidades</h2>
            <Link href="/comunidades" className="text-sm font-semibold text-brand-700 underline-offset-2 hover:underline">Ver todas</Link>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {groups.map((c) => (
              <li key={c.id}>
                <Link href={`/comunidades/${c.slug}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-comunidade">
                  <span className="ic ic-md mod-comunidade" aria-hidden="true"><Glyph d={NAV_ICONS.pin} size={20} /></span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{c.name}</span>
                    <span className="block text-sm text-stone-600">{KIND_COMMUNITY[c.kind]} · {c.members} {c.members === 1 ? 'membro' : 'membros'}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="safety flex items-start gap-2 text-sm" data-testid="home-safety">
        <span className="mt-0.5 text-oliva-600"><Glyph d={SHIELD} size={18} /></span>
        <span>Aqui ninguém paga para conseguir emprego, e seu telefone só aparece para quem você aceitar.</span>
      </p>
    </div>
  );
}
