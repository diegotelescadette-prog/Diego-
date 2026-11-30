import Image from 'next/image';
import Link from 'next/link';
import { InstallApp } from '@/components/InstallApp';
import { Glyph } from '@/components/CategoryIcon';
import { StoriesBar } from '@/components/StoriesBar';
import { CommunityFeed } from '@/components/CommunityFeed';
import { AgendaCard } from '@/components/AgendaCard';
import { Avatar } from '@/components/Avatar';
import { Entrada } from '@/components/Entrada';
import { getStories } from '@/lib/stories';
import { NAV_ICONS } from '@/lib/nav';
import { getAgenda } from '@/lib/agenda';
import { getPilotCity, getUser, photoUrl } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { SKY, hourIn, skyPeriod } from '@/lib/sky';
import { VERSE_CREDIT, verseDay, verseFor } from '@/lib/verses';

export const dynamic = 'force-dynamic';

function greeting(h: number) {
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

/** Nome público e foto de quem está vendo (a foto, por enquanto, só de quem tem perfil de prestador). */
async function me(userId: string) {
  const supabase = await createClient();
  const [{ data: nm }, { data: prof }] = await Promise.all([
    supabase.from('member_names').select('name').eq('user_id', userId).maybeSingle(),
    supabase.from('provider_profiles').select('display_name, photo_path').eq('id', userId).maybeSingle(),
  ]);
  const name = (nm?.name ?? prof?.display_name ?? '').trim();
  return { name, first: name ? name.split(/\s+/)[0] : null, photo: photoUrl(prof?.photo_path) };
}

/**
 * Início (V5): o feed social é o coração do app. No topo, a saudação com o versículo do dia (faixa baixa com a foto do céu),
 * os Momentos e o campo "O que você quer compartilhar hoje?". Depois, o próximo encontro e o feed com abas e filtros.
 * Os seis botões, a busca de serviços e os destaques ficam no Descobrir. Cada seção só aparece com conteúdo.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const city = await getPilotCity();
  const user = await getUser();
  // Sem conta: a página de entrada, que explica cada área e convida a entrar ou criar a conta.
  if (!user) return <Entrada vaga={(Array.isArray(sp.vaga) ? sp.vaga[0] : sp.vaga) ?? ''} timezone={city.timezone || 'America/Campo_Grande'} />;
  const [who, upcoming, stories] = await Promise.all([me(user.id), getAgenda(user.id, 1), getStories()]);
  const { data: vpref } = await (await createClient()).from('notification_prefs').select('verse').eq('user_id', user.id).maybeSingle();
  const verse = vpref?.verse === false ? null : verseFor(verseDay());
  const next = upcoming[0];
  const hour = hourIn(city.timezone || 'America/Campo_Grande');
  const period = skyPeriod(hour);
  const sky = SKY[period];
  const filtered = ['tipo', 'categoria', 'bairro', 'seguindo', 'pagina'].some((k) => sp[k]);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {!filtered && (
        <>
          <header className="dawn dawn-compact" data-testid="home-dawn" data-periodo={period}>
            <Image src={sky.src} alt={sky.alt} fill priority sizes="(min-width: 768px) 672px, 100vw" className="dawn-photo" style={{ objectPosition: sky.pos }} />
            <div className="dawn-text">
              <h1 className="text-[26px] leading-tight text-white sm:text-[32px]">{greeting(hour)}{who.first ? `, ${who.first}` : ''}.</h1>
              {verse ? (
                <section id="versiculo" aria-labelledby="ver-t" className="dawn-verse" data-testid="home-versiculo">
                  <h2 id="ver-t" className="text-xs font-bold uppercase tracking-wide text-[#ffc62b]">Versículo do dia</h2>
                  <blockquote className="serif mt-1 text-[17px] leading-snug text-white sm:text-[19px]">“{verse.text}”</blockquote>
                  <p className="mt-1 text-sm font-semibold text-white" data-testid="verse-ref">{verse.ref}</p>
                </section>
              ) : (
                <p className="mt-1 inline-block rounded-lg bg-[#1c1a17] px-2 py-0.5 text-[16px] font-semibold text-white">Gente de confiança, perto de você.</p>
              )}
            </div>
            <a className="dawn-credit" href={sky.href} target="_blank" rel="noopener noreferrer" data-testid="foto-credito">Foto: {sky.credit}</a>
          </header>
          {verse && <p className="-mt-3 px-1 text-xs text-stone-500" data-testid="verse-credit">Versículo: {VERSE_CREDIT}. <Link href="/conta#avisos" className="underline">Desligar o versículo</Link></p>}

          <InstallApp dismissible />

          <section aria-label="Momentos" data-testid="home-momentos">
            <StoriesBar groups={stories} loggedIn />
          </section>

          <Link href="/criar" className="compose-box" data-testid="home-compose">
            <Avatar src={who.photo} name={who.name || 'Você'} size={44} round />
            <span className="compose-prompt">O que você quer compartilhar hoje?</span>
            <span className="hidden sm:inline-flex" aria-hidden="true"><span className="ic ic-sm mod-comunidade"><Glyph d={NAV_ICONS.photo} size={18} /></span></span>
          </Link>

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
        <CommunityFeed sp={sp} city={city} userId={user.id} />
      </section>

      <p className="home-quote pb-2 text-[17px]" data-testid="home-quote">Servir bem é a nossa forma de cuidar do próximo.</p>
    </div>
  );
}
