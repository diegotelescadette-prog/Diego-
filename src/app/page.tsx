import Image from 'next/image';
import Link from 'next/link';
import { InstallApp } from '@/components/InstallApp';
import { StoriesBar } from '@/components/StoriesBar';
import { CommunityFeed } from '@/components/CommunityFeed';
import { AgendaCard } from '@/components/AgendaCard';
import { ComposeSheet } from '@/components/ComposeSheet';
import { AreasMenu, AreasStrip } from '@/components/AreasStrip';
import { JobsInFeed } from '@/components/JobsInFeed';
import { createOptions } from '@/lib/create-options';
import { getLatestJobs } from '@/lib/feed';
import { Entrada } from '@/components/Entrada';
import { getStories } from '@/lib/stories';
import { getAgenda } from '@/lib/agenda';
import { getPilotCity, getUser, photoUrl } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { getSuggestions } from '@/lib/discover';
import { Suggestions } from '@/components/social/Suggestions';
import { SKY, hourIn, skyPeriod } from '@/lib/sky';
import { VERSE_CREDIT, verseDay, verseFor } from '@/lib/verses';

export const dynamic = 'force-dynamic';

function greeting(h: number) {
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

/** Nome público, foto (do perfil profissional ou da conta) e se tem perfil de prestador. */
async function me(userId: string) {
  const supabase = await createClient();
  const [{ data: nm }, { data: prof }] = await Promise.all([
    supabase.from('member_names').select('name, photo_path').eq('user_id', userId).maybeSingle(),
    supabase.from('provider_profiles').select('display_name, photo_path, status').eq('id', userId).maybeSingle(),
  ]);
  const name = (nm?.name ?? prof?.display_name ?? '').trim();
  const photo = photoUrl((prof?.status === 'published' && prof.photo_path) || nm?.photo_path || prof?.photo_path);
  return { name, first: name ? name.split(/\s+/)[0] : null, photo, isProvider: !!prof };
}

/**
 * Início (V5): o feed social é o coração do app. No topo, a saudação com o versículo do dia (faixa baixa com a foto do céu),
 * os Momentos (só quando há algum) e o campo "O que você quer compartilhar hoje?". Depois, o próximo encontro e o feed.
 * Rede social com o trabalho em primeiro plano: no celular, botões Vagas, Meu currículo, Serviços e Mais; no meio do feed, o cartão
 * de vagas novas. No computador largo (2026-12-08), as áreas vão para a coluna da esquerda e as vagas e sugestões para a direita.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const city = await getPilotCity();
  const user = await getUser();
  // Sem conta: a página de entrada, que explica cada área e convida a entrar ou criar a conta.
  if (!user) return <Entrada vaga={(Array.isArray(sp.vaga) ? sp.vaga[0] : sp.vaga) ?? ''} timezone={city.timezone || 'America/Campo_Grande'} />;
  const [who, upcoming, stories, jobs, people] = await Promise.all([me(user.id), getAgenda(user.id, 1), getStories(), getLatestJobs(3), getSuggestions(6)]);
  const { data: vpref } = await (await createClient()).from('notification_prefs').select('verse').eq('user_id', user.id).maybeSingle();
  const verse = vpref?.verse === false ? null : verseFor(verseDay());
  const next = upcoming[0];
  const hour = hourIn(city.timezone || 'America/Campo_Grande');
  const period = skyPeriod(hour);
  const sky = SKY[period];
  const filtered = ['tipo', 'categoria', 'bairro', 'seguindo', 'pagina'].some((k) => sp[k]);

  const verseCredit = verse && <p className="px-1 text-xs text-stone-500" data-testid="verse-credit">Versículo: {VERSE_CREDIT}. <Link href="/conta#avisos" className="underline">Desligar o versículo</Link></p>;
  const suggestions = (testId: string, extra = '') => people.length > 0 ? (
    <section aria-labelledby={`${testId}-t`} className={`post space-y-3 p-4 ${extra}`} data-testid={testId}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={`${testId}-t`} className="font-bold text-stone-900">Pessoas que você talvez conheça</h3>
        <Link href="/rede#sugestoes" className="text-sm font-semibold text-brand-700 hover:underline">Ver todas</Link>
      </div>
      <Suggestions people={people} compact />
    </section>
  ) : undefined;

  return (
    <div className="inicio-cols" data-testid="inicio-cols">
      {/* Computador largo: áreas do app à esquerda, feed no meio, vagas e sugestões à direita. */}
      <aside className="inicio-left" aria-label="Áreas do app"><AreasMenu /></aside>

      <div className="inicio-feed space-y-5">
        {!filtered && (
          <>
            <header className="dawn dawn-compact" data-testid="home-dawn" data-periodo={period}>
              <Image src={sky.src} alt={sky.alt} fill priority sizes="(min-width: 768px) 672px, 100vw" className="dawn-photo" style={{ objectPosition: sky.pos }} />
              <div className="dawn-text">
                <h1 className="text-[22px] leading-tight text-white sm:text-[26px]">{greeting(hour)}{who.first ? `, ${who.first}` : ''}.</h1>
                {verse ? (
                  <section id="versiculo" aria-labelledby="ver-t" className="dawn-verse" data-testid="home-versiculo">
                    <h2 id="ver-t" className="sr-only">Versículo do dia</h2>
                    <blockquote className="serif text-[15px] leading-snug text-white sm:text-[17px]">“{verse.text}”</blockquote>
                    <p className="mt-0.5 text-[13px] font-semibold text-white" data-testid="verse-ref">{verse.ref}</p>
                  </section>
                ) : (
                  <p className="mt-1 inline-block rounded-lg bg-[#1c1a17] px-2 py-0.5 text-[16px] font-semibold text-white">Gente de confiança, perto de você.</p>
                )}
              </div>
              <a className="dawn-credit" href={sky.href} target="_blank" rel="noopener noreferrer" data-testid="foto-credito">Foto: {sky.credit}</a>
            </header>

            <InstallApp dismissible />

            {/* Os Momentos só aparecem quando há algum no ar: para criar um, o botão Criar já está sempre à mão. */}
            {stories.length > 0 && (
              <section aria-label="Momentos" data-testid="home-momentos">
                <StoriesBar groups={stories} loggedIn />
              </section>
            )}

            <AreasStrip />

            <ComposeSheet name={who.name} photo={who.photo} options={createOptions({ isProvider: who.isProvider })} />

            {next && (
              <section aria-labelledby="enc-t" data-testid="next-meeting">
                <h2 id="enc-t" className="mb-3 text-xl text-stone-900">Seu próximo encontro</h2>
                <AgendaCard item={next} />
              </section>
            )}
          </>
        )}

        <section aria-labelledby="feed-t" className="space-y-3" data-testid="home-feed">
          <h2 id="feed-t" className={filtered ? 'text-2xl text-stone-900' : 'sr-only'}>O que está acontecendo em {city.name}</h2>
          {/* No celular e no tablet as vagas e as sugestões entram no meio do feed; no computador largo vão para a coluna da direita. */}
          <CommunityFeed sp={sp} city={city} userId={user.id} insert={<JobsInFeed jobs={jobs} city={city.name} className="inicio-narrow" />}
            insertLater={suggestions('feed-sugestoes', 'inicio-narrow')} />
        </section>

        {!filtered && verseCredit}
        <p className="home-quote pb-2 text-[17px]" data-testid="home-quote">Servir bem é a nossa forma de cuidar do próximo.</p>
      </div>

      <aside className="inicio-right" aria-label="Vagas e sugestões">
        <JobsInFeed jobs={jobs} city={city.name} testId="coluna-vagas" />
        {suggestions('side-sugestoes')}
      </aside>
    </div>
  );
}
