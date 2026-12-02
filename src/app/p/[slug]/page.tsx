import Link from 'next/link';
import { getPoints } from '@/lib/points';
import { Glyph } from '@/components/CategoryIcon';
import { APP_NAME } from '@/config/brand';
import { safeNext } from '@/lib/validation';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { recordVisit } from '@/lib/performance';
import { ProfileDetails, type ProfileTab } from '@/components/ProfileDetails';
import { createAdminClient } from '@/lib/supabase/admin';
import { ConnectButtons } from '@/components/social/ConnectButtons';
import { getMemberCard } from '@/lib/social';
import { GeneralContactButton, ReportForm, UrgentContactButton } from '@/components/ProfileActions';
import { toggleFavorite, toggleFollow } from '@/app/p/actions';
import { loadProfile } from '@/lib/profile';
import { getNeighborhoods, getUser } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { generalMessage } from '@/lib/whatsapp';
import { InstagramLink } from '@/components/InstagramLink';
import { ShareOut } from '@/components/ShareOut';
import { PostCard } from '@/components/PostCard';
import { getPosts } from '@/lib/posts';
import { HighlightsBar } from '@/components/HighlightsBar';
import { getHighlights } from '@/lib/stories';
import { STATUS_LABEL } from '@/lib/types';
import { getRecommendations } from '@/lib/recommendations';
import { RecommendBlock } from '@/components/recommendations/RecommendBlock';
import { getInstagram, getPortfolio, getProfileRecommendations, getPublicProfile, getRecommendationRelations, getSkillEndorsements } from '@/lib/public-profile';
import { SkillsBoard } from '@/components/profile/SkillsBoard';
import { Recommendations } from '@/components/profile/Recommendations';
import { Portfolio } from '@/components/profile/Portfolio';

export const dynamic = 'force-dynamic';

type SP = { servico?: string; bairro?: string; cidade?: string; online?: string; hoje?: string; voltar?: string; aba?: string; denunciar?: string };

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = await loadProfile({ slug: (await params).slug });
  return { title: p ? `${p.display_name}${p.main_service ? ` · ${p.main_service.name}` : ''}` : 'Perfil' };
}

export default async function PerfilPublico({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const p = await loadProfile({ slug });
  if (!p) notFound();
  const user = await getUser();
  if (user && user.id !== p.id) await recordVisit(p.id, 'perfil');

  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => typeof v === 'string') as [string, string][]).toString();
  const here = `/p/${slug}${qs ? `?${qs}` : ''}`;

  // Contexto da busca → mensagem e eventual contato urgente
  const ctxService = p.services.find((s) => s.slug === sp.servico) ?? p.main_service ?? p.services[0];
  const nbs = p.city ? await getNeighborhoods(p.city.id) : [];
  const ctxNb = nbs.find((n) => n.slug === sp.bairro);
  const place = ctxNb ? `${ctxNb.name}, ${p.city?.name}` : p.city?.name ?? null;
  const online = sp.online === '1' || (!place && p.serves_online);
  const defaultMessage = generalMessage(ctxService?.name ?? 'um serviço', place, online);
  // Veio do "Preciso para hoje" (com ou sem bairro): contato sem login, revalidado no servidor.
  const urgentCtx = ctxService?.urgent_pilot && sp.hoje === '1' && sp.servico === ctxService.slug && p.available_today;

  let isFav = false;
  let isFollowing = false;
  const supabase = await createClient();
  if (user) {
    const [{ data }, { data: fol }] = await Promise.all([
      supabase.from('favorites').select('provider_id').eq('user_id', user.id).eq('provider_id', p.id).maybeSingle(),
      supabase.from('provider_follows').select('provider_id').eq('follower_id', user.id).eq('provider_id', p.id).maybeSingle(),
    ]);
    isFav = !!data;
    isFollowing = !!fol;
  }
  const { data: followers } = p.status === 'published' ? await supabase.rpc('follower_count', { p_provider: p.id }) : { data: 0 };
  const isOwner = user?.id === p.id;
  const instagram = user && p.status === 'published' ? await getInstagram(p.id) : null;
  const card = user && !isOwner ? await getMemberCard(p.id) : null;
  const rec = user && p.status === 'published' ? await getRecommendations(p.id) : null;
  const posts = p.status === 'published' ? await getPosts({ author: p.id, limit: 20 }) : [];
  const highlights = user && (p.status === 'published' || isOwner) ? await getHighlights(p.id) : [];
  const visible = !!user && (p.status === 'published' || isOwner);
  const [pro, endorsements, recs, relations, portfolio] = visible
    ? await Promise.all([getPublicProfile(p.id), getSkillEndorsements(p.id), getProfileRecommendations(p.id), isOwner ? Promise.resolve([]) : getRecommendationRelations(p.id), getPortfolio(p.id, isOwner)])
    : [null, [], [], [], { items: [], auto: true }] as const;
  // Número de pessoas que salvaram: só a contagem, lida pelo servidor (a lista de favoritos é privada).
  const saved = p.status === 'published'
    ? (await createAdminClient().from('favorites').select('provider_id', { count: 'exact', head: true }).eq('provider_id', p.id)).count ?? 0
    : 0;
  const { data: cr } = p.status === 'published' ? await supabase.rpc('provider_client_reviews', { p_provider: p.id }) : { data: null };
  const clientReviews = cr as { total: number; media: number | null } | null;
  const pts = p.status === 'published' ? (await getPoints([p.id])).get(p.id) : undefined;
  const stats = {
    points: pts, posts: posts.length, useful: posts.reduce((n, po) => n + po.reactions, 0), saved, followers: Number(followers ?? 0),
    clientReviews: clientReviews && clientReviews.total > 0 ? { total: Number(clientReviews.total), media: Number(clientReviews.media) } : undefined,
  };
  const tabs: ProfileTab[] = ['trabalhos', 'sobre', 'publicacoes', 'experiencia', 'habilidades', 'recomendacoes', 'portfolio'];
  const tab: ProfileTab = tabs.includes(sp.aba as ProfileTab) ? sp.aba as ProfileTab
    : p.work_photos.length ? 'trabalhos' : posts.length ? 'publicacoes' : 'sobre';
  const tabHref = (t: ProfileTab) => {
    const q = new URLSearchParams(Object.entries(sp).filter(([k, v]) => k !== 'aba' && typeof v === 'string') as [string, string][]);
    q.set('aba', t);
    return `/p/${slug}?${q}`;
  };

  const actions = p.status === 'published' && !isOwner ? (
    <>
      {p.channel && (
        <a className="btn-primary" href={`/api/canal/${p.id}`} target="_blank" rel="noopener noreferrer" data-testid="canal-oficial">Acessar canal oficial</a>
      )}
      {urgentCtx ? (
        <UrgentContactButton providerId={p.id} serviceId={ctxService.id} neighborhoodId={ctxNb?.id ?? null} cityId={p.city?.id ?? null} backHref={`/hoje?servico=${ctxService.slug}${ctxNb ? `&bairro=${ctxNb.slug}` : ''}`} />
      ) : user ? (
        <GeneralContactButton providerId={p.id} defaultMessage={defaultMessage} />
      ) : (
        <Link className="btn-zap" href={`/entrar?motivo=contato&next=${encodeURIComponent(here)}`}>Chamar no WhatsApp</Link>
      )}
      <form action={toggleFollow}>
        <input type="hidden" name="provider_id" value={p.id} />
        <input type="hidden" name="back" value={here} />
        <input type="hidden" name="following" value={isFollowing ? '1' : '0'} />
        <button type="submit" className={`${isFollowing ? 'btn-outline' : 'btn-primary'} w-full`} aria-pressed={isFollowing} data-testid="follow">
          {isFollowing ? 'Seguindo' : 'Seguir'}
        </button>
      </form>
      {card && <ConnectButtons id={p.id} name={p.display_name ?? 'Profissional'} state={card.state} canMessage={card.can_message} back={`/p/${p.slug}`} />}
      <form action={toggleFavorite}>
        <input type="hidden" name="provider_id" value={p.id} />
        <input type="hidden" name="back" value={here} />
        <input type="hidden" name="fav" value={isFav ? '1' : '0'} />
        <button type="submit" className="btn-outline w-full" aria-pressed={isFav}><Glyph d={'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z'} size={18} /> {isFav ? 'Salvo' : 'Salvar'}</button>
      </form>
      {instagram && <InstagramLink handle={instagram} className="btn-outline w-full" />}
      <ShareOut path={`/p/${p.slug}`} title={`${p.display_name ?? 'Profissional'} no Ágape`} label="Compartilhar perfil" className="btn-outline w-full" block />
    </>
  ) : null;

  // Volta para a mesma busca, com todos os filtros (só caminhos internos de busca).
  const back = sp.voltar && /^\/(buscar|hoje|favoritos)(\?|$)/.test(safeNext(sp.voltar, '')) ? sp.voltar : null;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {back && (
        <Link href={back} className="inline-flex min-h-11 items-center gap-1 font-semibold text-brand-700 underline" data-testid="back-to-results">
          <span aria-hidden="true">←</span> Voltar aos resultados
        </Link>
      )}
      {p.status !== 'published' && (
        <p role="status" className="rounded-xl bg-hoje-100 p-3 text-stone-900">
          Prévia — este perfil está <strong>{STATUS_LABEL[p.status]}</strong> e não aparece para visitantes.
        </p>
      )}
      {isOwner && p.status === 'published' && (
        <p className="rounded-xl bg-brand-50 p-3 text-brand-900">É assim que os clientes veem seu perfil. <Link className="underline" href="/painel">Voltar ao painel</Link></p>
      )}
      <ProfileDetails p={p} pro={pro}
        skills={pro && endorsements.length ? <SkillsBoard userId={p.id} skills={[...endorsements]} canEndorse={card?.state === 'conectados'} /> : undefined}
        recommendations={visible && (recs.length || relations.length || isOwner)
          ? <Recommendations userId={p.id} name={p.display_name ?? 'este profissional'} recs={[...recs]} relations={[...relations]} owner={isOwner} /> : undefined}
        portfolio={portfolio.items.length ? <Portfolio items={[...portfolio.items]} owner={isOwner} auto={portfolio.auto} /> : undefined}
        highlights={highlights.length ? <HighlightsBar ownerId={p.id} highlights={highlights} /> : null} actions={actions} stats={p.status === 'published' ? stats : undefined} tab={tab} tabHref={tabHref}
        publications={posts.length > 0 ? (
          <div className="space-y-4">
            <h2 className="sr-only">Publicações</h2>
            {posts.map((po) => <PostCard key={po.id} post={po} viewerId={user?.id ?? null} message={defaultMessage} />)}
          </div>
        ) : null} />
      {rec && (
        <RecommendBlock providerId={p.id} name={p.display_name ?? 'este profissional'} back={`/p/${p.slug}`} rec={rec} canRecommend={!isOwner} />
      )}
      {p.channel && (
        <p className="rounded-xl bg-stone-50 p-3 text-sm text-stone-700" data-testid="credit-notice">
          Proposta, análise de crédito, CPF, renda e documentos do imóvel são tratados somente no canal oficial da instituição. O {APP_NAME} não recebe esses dados. Desconfie de promessa de aprovação garantida ou de pedido de pagamento antecipado, e denuncie.
        </p>
      )}
      {!user && p.status === 'published' && !urgentCtx && (
        <p className="text-sm text-stone-600">Para chamar pelo WhatsApp a partir da busca geral, entre com e-mail e senha. Você volta para este perfil logo depois.</p>
      )}
      {p.status === 'published' && !isOwner && (
        <section className="card space-y-2 p-4" aria-labelledby="seg-t" data-testid="safety-tips">
          <h2 id="seg-t" className="font-bold text-stone-900">Antes de contratar</h2>
          <ul className="list-inside list-disc space-y-1 text-sm text-stone-700">
            <li>Combine o serviço e o valor por escrito antes de começar.</li>
            <li>Pague só depois do serviço feito. Desconfie de quem pede Pix adiantado.</li>
            <li>Veja os trabalhos, as avaliações e as indicações deste perfil.</li>
          </ul>
          <p className="text-sm text-stone-700">Algo estranho? <a href={`/p/${p.slug}?denunciar=1#denunciar`} className="font-semibold text-red-800 underline" data-testid="report-link">Denunciar este perfil</a>. A equipe analisa e quem denuncia não é identificado.</p>
        </section>
      )}
      {p.status === 'published' && !isOwner && (
        <details className="card p-4" id="denunciar" open={sp.denunciar === '1'}>
          <summary className="cursor-pointer font-semibold text-stone-700">Denunciar perfil</summary>
          <div className="mt-3">
            {user ? <ReportForm providerId={p.id} /> : (
              <Link className="btn-outline" href={`/entrar?motivo=denuncia&next=${encodeURIComponent(here)}`}>Entre para denunciar</Link>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
