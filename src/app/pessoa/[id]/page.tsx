import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Avatar } from '@/components/Avatar';
import { PostCard } from '@/components/PostCard';
import { ConnectButtons } from '@/components/social/ConnectButtons';
import { ExperienceSection, OpenToWork, hasExperience, hasSkills } from '@/components/profile/ProSections';
import { SkillsBoard } from '@/components/profile/SkillsBoard';
import { Recommendations } from '@/components/profile/Recommendations';
import { Portfolio } from '@/components/profile/Portfolio';
import { getPilotCity, getUser } from '@/lib/data';
import { HighlightsBar } from '@/components/HighlightsBar';
import { getHighlights } from '@/lib/stories';
import { getPosts } from '@/lib/posts';
import { getInstagram, getPortfolio, getProfileRecommendations, getPublicPhoto, getPublicProfile, getRecommendationRelations, getSkillEndorsements } from '@/lib/public-profile';
import { InstagramLink } from '@/components/InstagramLink';
import { ShareOut } from '@/components/ShareOut';
import { PRO_TAB_LABEL, type ProTab } from '@/lib/public-profile-shared';
import { getMemberCard } from '@/lib/social';
import { generalMessage } from '@/lib/whatsapp';
import { recordVisit } from '@/lib/performance';

export const metadata: Metadata = { title: 'Pessoa' };
export const dynamic = 'force-dynamic';

/**
 * Perfil de uma pessoa (V5, Fase 3): capa, foto, nome público, frase profissional, "Aberto a trabalho", bairro, conexões,
 * Conectar e Mensagem; abas Publicações · Sobre · Experiência · Habilidades. Do currículo, só o que a pessoa escolheu mostrar.
 * Nada de telefone, e-mail ou nome completo.
 */
export default async function Pessoa({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string; aba?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/pessoa/${id}`)}`);
  const card = await getMemberCard(id);
  if (!card) notFound();
  const blocked = card.state === 'bloqueado';
  const none = <T,>(v: T) => Promise.resolve(v);
  const [posts, city, highlights, pro, photo, skills, recs, relations, portfolio, , instagram] = await Promise.all([
    blocked ? none([]) : getPosts({ author: id, limit: 20 }), getPilotCity(),
    blocked ? none([]) : getHighlights(id), blocked ? none(null) : getPublicProfile(id), getPublicPhoto(id),
    blocked ? none([]) : getSkillEndorsements(id), blocked ? none([]) : getProfileRecommendations(id), blocked ? none([]) : getRecommendationRelations(id),
    blocked ? none({ items: [], auto: true }) : getPortfolio(id, card.state === 'eu'),
    blocked || card.state === 'eu' ? null : recordVisit(id, 'perfil'),
    blocked ? none(null) : getInstagram(id),
  ]);
  const since = new Date(card.since).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Campo_Grande' });
  const mine = card.state === 'eu';

  const tabs: ProTab[] = [
    ...(posts.length ? ['publicacoes' as const] : []),
    'sobre',
    ...(hasExperience(pro) ? ['experiencia' as const] : []),
    ...(hasSkills(pro) ? ['habilidades' as const] : []),
    ...(recs.length || relations.length || mine ? ['recomendacoes' as const] : []),
    ...(portfolio.items.length ? ['portfolio' as const] : []),
  ];
  const tab: ProTab = tabs.includes(sp.aba as ProTab) ? sp.aba as ProTab : tabs[0];

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="person-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="person-msg">{sp.erro}</p>}
      <article className="card overflow-hidden" data-testid="person-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div className="pf-cover" data-testid="profile-cover">{pro?.cover && <img src={pro.cover} alt="" />}</div>
        <div className="space-y-4 px-4 pb-5 sm:px-6">
          <div>
            <div className="pf-avatar"><Avatar src={photo} name={card.name} size={96} round /></div>
            <h1 className="mt-2 text-2xl text-stone-900">{card.name}</h1>
            {pro?.headline && <p className="text-[17px] text-stone-800" data-testid="profile-headline">{pro.headline}</p>}
            <p className="text-sm text-stone-600">{card.neighborhood ? `${card.neighborhood} · ` : ''}no Ágape desde {since}</p>
            {pro && <OpenToWork pro={pro} />}
            <p className="mt-2 text-sm text-stone-700" data-testid="person-connections">
              {card.connections === 1 ? '1 conexão' : `${card.connections} conexões`}
            </p>
            {(card.absences ?? 0) >= 2 && (
              <p className="mt-1 text-sm font-semibold text-stone-800" data-testid="person-absences">Faltou ou cancelou em cima da hora {card.absences} vezes nos últimos 6 meses</p>
            )}
          </div>
          {card.provider_slug && <Link href={`/p/${card.provider_slug}`} className="btn-outline min-h-11 w-full px-4">Ver perfil de prestador</Link>}
          {!blocked && (
            <div className="flex flex-wrap gap-2" data-testid="person-links">
              {instagram && <InstagramLink handle={instagram} />}
              <ShareOut path={`/pessoa/${card.id}`} title={`${card.name} no Ágape`} label={mine ? 'Compartilhar meu perfil' : 'Compartilhar perfil'} />
            </div>
          )}
          {mine ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Link href="/perfil/editar" className="btn-primary min-h-11 px-4" data-testid="edit-profile">Editar perfil</Link>
              <Link href="/conexoes" className="btn-outline min-h-11 px-4">Minhas conexões</Link>
              <Link href="/desempenho" className="btn-ghost min-h-11 px-4 sm:col-span-2" data-testid="my-performance">Ver seu desempenho</Link>
            </div>
          ) : <ConnectButtons id={card.id} name={card.name} state={card.state} canMessage={card.can_message} back={`/pessoa/${card.id}`} />}
          {!mine && card.state !== 'conectados' && !card.can_message && !blocked && (
            <p className="text-sm text-stone-600">Mensagens ficam liberadas depois que vocês se conectam.</p>
          )}
        </div>
        <HighlightsBar ownerId={card.id} highlights={highlights} />
        {!blocked && (
          <>
            <nav aria-label="Seções do perfil" className="pf-tabs" data-testid="profile-tabs">
              {tabs.map((t) => (
                <Link key={t} href={`/pessoa/${card.id}?aba=${t}`} scroll={false} replace aria-current={tab === t ? 'page' : undefined}>{PRO_TAB_LABEL[t]}</Link>
              ))}
            </nav>
            {tab === 'sobre' && (
              <section aria-labelledby="pf-sobre" className="space-y-3 p-4 sm:p-5" data-testid="profile-about">
                <h2 id="pf-sobre" className="sr-only">Sobre</h2>
                {pro?.about ? <p className="whitespace-pre-line text-stone-800">{pro.about}</p>
                  : <p className="text-stone-600">{mine ? 'Conte quem você é, o que faz e o que procura. ' : 'Sem apresentação ainda.'}{mine && <Link href="/perfil/editar" className="font-semibold text-brand-700 underline">Escrever agora</Link>}</p>}
                {mine && !hasExperience(pro) && (
                  <p className="rounded-xl bg-sage p-3 text-sm text-stone-800" data-testid="profile-resume-tip">
                    Procurando trabalho? Mostre sua experiência e suas habilidades aqui, direto do seu currículo. <Link href="/perfil/editar" className="font-semibold underline">Escolher o que mostrar</Link>
                  </p>
                )}
              </section>
            )}
            {tab === 'experiencia' && pro && <ExperienceSection pro={pro} />}
            {tab === 'habilidades' && pro && (
              <SkillsBoard userId={card.id} canEndorse={card.state === 'conectados'}
                skills={skills.length ? skills : pro.skills.map((x) => ({ skill: x, total: 0, mine: false, names: [] }))} />
            )}
            {tab === 'portfolio' && <Portfolio items={portfolio.items} owner={mine} auto={portfolio.auto} />}
            {tab === 'recomendacoes' && <Recommendations userId={card.id} name={card.name} recs={recs} relations={relations} owner={mine} />}
          </>
        )}
      </article>
      {tab === 'publicacoes' && posts.length > 0 && (
        <section aria-labelledby="pp-t" className="space-y-3" data-testid="profile-posts">
          <h2 id="pp-t" className="sr-only">Publicações</h2>
          {posts.map((p) => <PostCard key={p.id} post={p} viewerId={user.id} message={generalMessage(p.service ?? 'um serviço', city.name, false)} />)}
        </section>
      )}
    </div>
  );
}
