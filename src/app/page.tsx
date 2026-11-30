import Image from 'next/image';
import { InstallApp } from '@/components/InstallApp';
import Link from 'next/link';
import { Glyph } from '@/components/CategoryIcon';
import { PostCard } from '@/components/PostCard';
import { StoriesBar } from '@/components/StoriesBar';
import { getPosts } from '@/lib/posts';
import { getStories } from '@/lib/stories';
import { FIRST_GOALS, NAV_ICONS, type FirstGoal } from '@/lib/nav';
import { generalMessage } from '@/lib/whatsapp';
import { getAgenda } from '@/lib/agenda';
import { EventCard } from '@/components/events/EventCard';
import { getEvents } from '@/lib/events';
import { AgendaCard } from '@/components/AgendaCard';
import { getPilotCity, getUser } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { SKY, hourIn, skyPeriod } from '@/lib/sky';
import { Entrada } from '@/components/Entrada';
import { Avatar } from '@/components/Avatar';
import { getNetworkRecommended } from '@/lib/recommendations';
import { networkLabel } from '@/lib/recommendations-shared';
import { VERSE_CREDIT, verseDay, verseFor } from '@/lib/verses';
import { getWeeklyHighlights } from '@/lib/points';
import { levelOf, pointsText } from '@/lib/points-shared';

export const dynamic = 'force-dynamic';

const SEARCH = 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4';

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
const SHIELD = 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5';
/** Publicações do feed na Início; o resto fica na Comunidade. */
const FEED = 10;
const BOLT = 'M13 2 4 14h7l-1 8 9-12h-7z';

function greeting(h: number) {
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

async function firstName(userId: string | undefined) {
  if (!userId) return null;
  const supabase = await createClient();
  const [{ data: nm }, { data: prof }] = await Promise.all([
    supabase.from('member_names').select('name').eq('user_id', userId).maybeSingle(),
    supabase.from('provider_profiles').select('display_name').eq('id', userId).maybeSingle(),
  ]);
  const name = (nm?.name ?? prof?.display_name ?? '').trim();
  return name ? name.split(/\s+/)[0] : null;
}

/**
 * Tela inicial (v3): saudação e a grade de seis botões, igual para todas as contas. Abaixo, o próximo encontro,
 * a faixa de Momentos e o feed da comunidade (como numa rede social), com a busca de serviços logo abaixo do topo. Cada seção só aparece quando tem conteúdo.
 * "Indicados pela sua rede" mostra profissionais indicados pelas suas conexões.
 */
export default async function Home({ searchParams }: { searchParams: Promise<{ vaga?: string }> }) {
  const city = await getPilotCity();
  const user = await getUser();
  // Sem conta: a página de entrada, que explica cada área e convida a entrar ou criar a conta.
  if (!user) return <Entrada vaga={(await searchParams).vaga ?? ''} timezone={city.timezone || 'America/Campo_Grande'} />;
  const [name, upcoming, stories, posts, week, picks, stars] = await Promise.all([
    firstName(user.id), getAgenda(user.id, 1), getStories(), getPosts({ citySlug: city.slug, limit: FEED + 1 }), getEvents({ days: 7, limit: 3 }), getNetworkRecommended(6), getWeeklyHighlights(6),
  ]);
  const { data: vpref } = await (await createClient()).from('notification_prefs').select('verse').eq('user_id', user.id).maybeSingle();
  const verse = vpref?.verse === false ? null : verseFor(verseDay());
  const next = upcoming[0];
  const hour = hourIn(city.timezone || 'America/Campo_Grande');
  const period = skyPeriod(hour);
  const sky = SKY[period];

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="dawn" data-testid="home-dawn" data-periodo={period}>
        <Image src={sky.src} alt={sky.alt} fill priority sizes="(min-width: 1024px) 896px, 100vw" className="dawn-photo" style={{ objectPosition: sky.pos }} />
        <div className="dawn-text">
          <h1 className="text-[32px] leading-tight text-white sm:text-[42px]">{greeting(hour)}{name ? `, ${name}` : ''}.</h1>
          {verse ? (
            <section id="versiculo" aria-labelledby="ver-t" className="dawn-verse" data-testid="home-versiculo">
              <h2 id="ver-t" className="text-xs font-bold uppercase tracking-wide text-[#ffc62b]">Versículo do dia</h2>
              <blockquote className="serif mt-1 text-[19px] leading-snug text-white sm:text-[22px]">“{verse.text}”</blockquote>
              <p className="mt-1 text-sm font-semibold text-white" data-testid="verse-ref">{verse.ref}</p>
            </section>
          ) : (
            <p className="mt-1 inline-block rounded-lg bg-[#1c1a17] px-2 py-0.5 text-[17px] font-semibold text-white">Gente de confiança, perto de você.</p>
          )}
        </div>
        <a className="dawn-credit" href={sky.href} target="_blank" rel="noopener noreferrer" data-testid="foto-credito">Foto: {sky.credit}</a>
      </header>
      {verse && <p className="-mt-6 px-1 text-xs text-stone-500" data-testid="verse-credit">Versículo: {VERSE_CREDIT}. <Link href="/conta#avisos" className="underline">Desligar o versículo</Link></p>}

      {user && <InstallApp dismissible />}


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
      </section>

      {next && (
        <section aria-labelledby="enc-t" data-testid="next-meeting">
          <h2 id="enc-t" className="mb-3 text-xl text-stone-900">Seu próximo encontro</h2>
          <AgendaCard item={next} />
        </section>
      )}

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

      {stories.some((g) => !g.mine) && (
        <section aria-labelledby="mom-t" data-testid="home-momentos">
          <h2 id="mom-t" className="mb-2 text-xl text-stone-900">Momentos</h2>
          <StoriesBar groups={stories} loggedIn />
        </section>
      )}

      <section aria-labelledby="feed-t" className="space-y-4" data-testid="home-feed">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="feed-t" className="text-xl text-stone-900">O que está acontecendo em {city.name}</h2>
          <Link href="/comunidade" className="text-sm font-semibold text-brand-700 underline-offset-2 hover:underline">Ver tudo</Link>
        </div>
        <Link href="/publicar?tipo=dia_a_dia" className="post flex min-h-14 items-center gap-3 px-4 text-stone-600 hover:border-brand-300" data-testid="home-compose">
          <span className="ic ic-sm mod-comunidade" aria-hidden="true"><Glyph d={NAV_ICONS.plus} size={18} /></span>
          Conte do seu dia ou mostre um trabalho
        </Link>
        {posts.slice(0, FEED).map((p) => <PostCard key={p.id} post={p} viewerId={user.id} message={generalMessage(p.service ?? p.category ?? 'um serviço', city.name, false)} />)}
        {posts.length > FEED && <Link href="/comunidade?pagina=2#feed" className="btn-outline w-full" data-testid="home-more">Ver mais publicações</Link>}
      </section>


      <p className="safety flex items-start gap-2 text-sm" data-testid="home-safety">
        <span className="mt-0.5 text-oliva-600"><Glyph d={SHIELD} size={18} /></span>
        <span>Aqui ninguém paga para conseguir emprego, e seu telefone só aparece para quem você aceitar.</span>
      </p>

      <p className="home-quote pb-2 text-[17px]" data-testid="home-quote">Servir bem é a nossa forma de cuidar do próximo.</p>
    </div>
  );
}
