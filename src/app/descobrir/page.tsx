import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Glyph } from '@/components/CategoryIcon';
import { AreasGrid } from '@/components/AreasGrid';
import { Avatar } from '@/components/Avatar';
import { EventCard } from '@/components/events/EventCard';
import { NAV_ICONS } from '@/lib/nav';
import { getCatalog, getNeighborhoods, getPilotCity, getUser, photoUrl } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import type { ProviderCardData } from '@/lib/types';
import { getFeed } from '@/lib/posts';
import { getDiscoverPeople, getDiscoverShops, getNewInHood } from '@/lib/discover';
import { CATEGORY_LABEL } from '@/lib/commerce-shared';
import type { CommerceCategory } from '@/lib/commerce-shared';
import { getEvents } from '@/lib/events';
import { getLatestJobs } from '@/lib/feed';
import { getNetworkRecommended } from '@/lib/recommendations';
import { networkLabel } from '@/lib/recommendations-shared';
import { getWeeklyHighlights } from '@/lib/points';
import { levelOf, pointsText } from '@/lib/points-shared';
import { getCommunities, getRecommendedCommunities, KIND_COMMUNITY } from '@/lib/social';

export const metadata: Metadata = { title: 'Descobrir' };
export const dynamic = 'force-dynamic';

const SEARCH = 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4';
const SHIELD = 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5';


type SP = { categoria?: string; bairro?: string };

function Head({ id, title, href, more = 'Ver tudo' }: { id: string; title: string; href?: string; more?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h2 id={id} className="text-xl text-stone-900">{title}</h2>
      {href && <Link href={href} className="text-sm font-semibold text-brand-700 underline-offset-2 hover:underline">{more}</Link>}
    </div>
  );
}

/**
 * Descobrir (V5, Fase 4): tudo o que a cidade oferece num lugar só, com filtro por categoria e bairro guardado no endereço.
 * Ordem: Vagas e Currículo primeiro; depois pessoas para conhecer, profissionais, empresas locais, trabalhos realizados,
 * eventos, comunidades e publicações populares. Cada seção só aparece com conteúdo e tem "Ver tudo". Nenhum telefone ou dado privado.
 */
export default async function Descobrir({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect('/entrar?next=/descobrir');
  const city = await getPilotCity();
  const [catalog, hoods] = await Promise.all([getCatalog(), getNeighborhoods(city.id)]);
  const category = catalog.find((c) => c.slug === sp.categoria) ?? null;
  const hood = hoods.find((n) => n.slug === sp.bairro) ?? null;
  const filtered = !!(category || hood);
  const supabase = await createClient();
  const [week, picks, stars, jobs, communities, recommended, people, pros, shops, works, popular, fresh] = await Promise.all([
    getEvents({ days: 7, limit: 3 }), filtered ? Promise.resolve([]) : getNetworkRecommended(6), filtered ? Promise.resolve([]) : getWeeklyHighlights(6),
    getLatestJobs(4), getCommunities(), getRecommendedCommunities(),
    getDiscoverPeople(hood?.id ?? null, 6),
    supabase.rpc('search_providers', { p_city_slug: city.slug, p_category_slug: category?.slug ?? null, p_neighborhood_slug: hood?.slug ?? null, p_limit: 6 })
      .then(({ data }) => (data ?? []) as ProviderCardData[]),
    category ? Promise.resolve([]) : getDiscoverShops(hood?.id ?? null, 6),
    getFeed({ mode: 'recentes', citySlug: city.slug, kind: 'trabalho', category: category?.slug ?? null, neighborhood: hood?.id ?? null, limit: 6 }),
    getFeed({ mode: 'para_voce', citySlug: city.slug, category: category?.slug ?? null, neighborhood: hood?.id ?? null, limit: 4 }),
    filtered ? Promise.resolve([]) : getNewInHood(6),
  ]);
  const seen = new Set(recommended.map((c) => c.id));
  const groups = [
    ...recommended.map((c) => ({ id: c.id, slug: c.slug, name: c.name, kind: c.kind, members: c.members, why: c.reason as string | null })),
    ...[...communities].filter((c) => !seen.has(c.id)).sort((a, b) => b.posts_week - a.posts_week || b.members - a.members)
      .map((c) => ({ id: c.id, slug: c.slug, name: c.name, kind: c.kind, members: c.members, why: null as string | null })),
  ].slice(0, 4);
  const qs = (extra: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(extra)) if (v) u.set(k, v);
    const t = u.toString();
    return t ? `?${t}` : '';
  };
  const buscar = `/buscar${qs({ categoria: category?.slug, bairro: hood?.slug, cidade: city.slug })}`;
  const cutoff = (t: string, n = 140) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="space-y-1">
        <h1 className="text-3xl text-stone-900">Descobrir {city.name}</h1>
        <p className="text-stone-600">Vagas, profissionais, comércio, eventos e comunidades perto de você.</p>
      </header>

      <form action="/buscar" method="get" role="search" data-testid="home-search" aria-label="Buscar serviço">
        <div className="home-search">
          <Glyph d={SEARCH} size={20} />
          <input name="q" aria-label="Buscar serviço ou profissional" placeholder="Buscar: chuveiro, diarista, chaveiro" enterKeyHint="search" />
          <input type="hidden" name="cidade" value={city.slug} />
          <button className="btn-primary min-h-10 px-4" type="submit">Buscar</button>
        </div>
      </form>

      <form method="get" action="/descobrir" className="card grid gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" data-testid="descobrir-filtros" aria-label="Filtrar o Descobrir">
        <label className="block text-sm font-semibold text-stone-800">Categoria
          <select name="categoria" defaultValue={category?.slug ?? ''} className="input mt-1 min-h-11 w-full" data-testid="filtro-categoria">
            <option value="">Todas</option>
            {catalog.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold text-stone-800">Bairro
          <select name="bairro" defaultValue={hood?.slug ?? ''} className="input mt-1 min-h-11 w-full" data-testid="filtro-bairro">
            <option value="">Toda a cidade</option>
            {hoods.map((n) => <option key={n.slug} value={n.slug}>{n.name}</option>)}
          </select>
        </label>
        <div className="flex gap-2">
          <button className="btn-primary min-h-11 px-4" data-testid="filtro-aplicar">Filtrar</button>
          {filtered && <Link href="/descobrir" className="btn-ghost min-h-11 px-3" data-testid="filtro-limpar">Limpar</Link>}
        </div>
        {filtered && (
          <p className="text-sm text-stone-700 sm:col-span-3" data-testid="filtro-ativo" role="status">
            Mostrando {category ? category.name : 'todas as categorias'} · {hood ? hood.name : 'toda a cidade'}
          </p>
        )}
      </form>

      <section aria-labelledby="trab-t" className="space-y-2" data-testid="descobrir-trabalho">
        <h2 id="trab-t" className="sr-only">Trabalho e currículo</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <Link href="/vagas" className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-atalho-vagas">
            <span className="ic ic-md mod-trabalho" aria-hidden="true"><Glyph d={NAV_ICONS.briefcase} size={22} /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-stone-900">Vagas de emprego</span>
              <span className="block text-sm text-stone-600">Vagas de Campo Grande, sem pagar nada para se candidatar.</span>
            </span>
            <span aria-hidden="true" className="text-stone-400">›</span>
          </Link>
          <Link href="/curriculo" className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-atalho-curriculo">
            <span className="ic ic-md mod-trabalho" aria-hidden="true"><Glyph d={NAV_ICONS.briefcase} size={22} /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-stone-900">Meu currículo</span>
              <span className="block text-sm text-stone-600">Monte, baixe em PDF e use para se candidatar.</span>
            </span>
            <span aria-hidden="true" className="text-stone-400">›</span>
          </Link>
        </div>
      </section>

      {jobs.length > 0 && (
        <section aria-labelledby="vag-t" className="space-y-2" data-testid="descobrir-vagas">
          <Head id="vag-t" title="Vagas novas" href="/vagas" more="Ver todas" />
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

      {!filtered && <AreasGrid />}
      {!filtered && (
        <section aria-label="Vídeos">
          <Link href="/videos" className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-videos">
            <span className="ic ic-md mod-comunidade" aria-hidden="true"><Glyph d={NAV_ICONS.play} size={22} /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-stone-900">Vídeos</span>
              <span className="block text-sm text-stone-600">Trabalhos, comércio e o dia a dia da cidade, um vídeo por tela.</span>
            </span>
            <span aria-hidden="true" className="text-stone-400">›</span>
          </Link>
        </section>
      )}

      {fresh.length > 0 && (
        <section aria-labelledby="novo-t" className="space-y-2" data-testid="descobrir-novo-bairro">
          <Head id="novo-t" title="Novo no seu bairro" href="/?aba=meu-bairro" more="Ver Meu bairro" />
          <ul className="grid gap-2 sm:grid-cols-2">
            {fresh.map((n) => (
              <li key={`${n.kind}-${n.id}`}>
                <Link href={n.href} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-novo-item">
                  {n.kind === 'profissional'
                    ? <Avatar src={n.photo} name={n.name} size={48} />
                    : <span className={`ic ic-md ${n.kind === 'loja' ? 'mod-comercio' : 'mod-comunidade'}`} aria-hidden="true"><Glyph d={n.kind === 'loja' ? NAV_ICONS.briefcase : NAV_ICONS.pin} size={20} /></span>}
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{n.name}</span>
                    <span className="block text-sm text-stone-600">
                      {n.kind === 'profissional' ? `Profissional novo${n.subtitle ? ` · ${n.subtitle}` : ''}`
                        : n.kind === 'loja' ? `Loja nova · ${CATEGORY_LABEL[n.subtitle as CommerceCategory] ?? 'Comércio'}` : `Evento · ${n.subtitle}`}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {people.length > 0 && (
        <section aria-labelledby="pes-t" className="space-y-2" data-testid="descobrir-pessoas">
          <Head id="pes-t" title="Pessoas para conhecer" href="/conexoes" />
          <ul className="grid gap-2 sm:grid-cols-2">
            {people.map((p) => (
              <li key={p.id}>
                <Link href={`/pessoa/${p.id}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-pessoa">
                  <Avatar src={p.photo} name={p.name} size={48} round />
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{p.name}</span>
                    {p.headline && <span className="block truncate text-sm text-stone-700">{p.headline}</span>}
                    <span className="block text-sm text-brand-700">{p.reason}{p.neighborhood && p.reason !== 'Do seu bairro' ? ` · ${p.neighborhood}` : ''}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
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

      {pros.length > 0 && (
        <section aria-labelledby="pro-t" className="space-y-2" data-testid="descobrir-profissionais">
          <Head id="pro-t" title={category ? `Profissionais de ${category.name}` : 'Profissionais em destaque'} href={buscar} />
          <ul className="grid gap-2 sm:grid-cols-2">
            {pros.map((p) => (
              <li key={p.id}>
                <Link href={`/p/${p.slug}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-profissional">
                  <Avatar src={photoUrl(p.photo_path)} name={p.display_name} size={48} />
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{p.display_name}</span>
                    {p.main_service && <span className="block text-sm text-stone-600">{p.main_service}</span>}
                    {p.area_label && <span className="block truncate text-sm text-stone-500">{p.area_label}</span>}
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

      {shops.length > 0 && (
        <section aria-labelledby="emp-t" className="space-y-2" data-testid="descobrir-empresas">
          <Head id="emp-t" title="Empresas locais" href="/comercio" />
          <ul className="grid gap-2 sm:grid-cols-2">
            {shops.map((s) => (
              <li key={s.id}>
                <Link href={`/comercio/loja/${s.slug}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-empresa">
                  {s.logo
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={s.logo} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
                    : <span className="mod-comercio grid h-12 w-12 shrink-0 place-items-center rounded-xl text-xl font-bold" aria-hidden="true">{s.name.slice(0, 1).toUpperCase()}</span>}
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{s.name}{s.verified && <span className="ml-1 text-sm text-brand-700">· verificada</span>}</span>
                    <span className="block text-sm text-stone-600">{CATEGORY_LABEL[s.category as CommerceCategory] ?? s.category}{s.neighborhood ? ` · ${s.neighborhood}` : ''}</span>
                    <span className="block text-sm text-stone-500" data-testid="descobrir-empresa-info">
                      {s.followers === 1 ? '1 seguidor' : `${s.followers} seguidores`}{s.reviews > 0 && s.rating != null ? ` · ★ ${s.rating.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}` : ''}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {works.length > 0 && (
        <section aria-labelledby="tr-t" className="space-y-2" data-testid="descobrir-trabalhos">
          <Head id="tr-t" title="Trabalhos realizados" href={`/videos`} more="Ver vídeos" />
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {works.map((w) => {
              const pic = w.media.find((m) => m.kind === 'foto');
              return (
                <li key={w.id}>
                  <Link href={`/comunidade/${w.id}`} className="card block overflow-hidden hover:border-brand-300" data-testid="descobrir-trabalho-item">
                    {pic
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={pic.url} alt="" className="aspect-square w-full object-cover" />
                      : <span className="mod-trabalho grid aspect-square w-full place-items-center p-3 text-center text-sm">{cutoff(w.body, 80)}</span>}
                    <span className="block p-2">
                      <span className="block truncate text-sm font-semibold text-stone-900">{w.service ?? 'Trabalho'}</span>
                      <span className="block truncate text-xs text-stone-600">{w.author.name}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {week.length > 0 && !filtered && (
        <section aria-labelledby="pal-t" className="space-y-2" data-testid="home-eventos">
          <Head id="pal-t" title="Eventos esta semana" href="/eventos?semana=1" more="Ver todos" />
          <ul className="space-y-2">{week.map((e) => <li key={e.id}><EventCard e={e} /></li>)}</ul>
        </section>
      )}

      {groups.length > 0 && (
        <section aria-labelledby="com-t" className="space-y-2" data-testid="descobrir-comunidades">
          <Head id="com-t" title="Comunidades" href="/comunidades" more="Ver todas" />
          <ul className="grid gap-2 sm:grid-cols-2">
            {groups.map((c) => (
              <li key={c.id}>
                <Link href={`/comunidades/${c.slug}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="descobrir-comunidade">
                  <span className="ic ic-md mod-comunidade" aria-hidden="true"><Glyph d={NAV_ICONS.pin} size={20} /></span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{c.name}</span>
                    <span className="block text-sm text-stone-600">{KIND_COMMUNITY[c.kind]} · {c.members} {c.members === 1 ? 'membro' : 'membros'}</span>
                    {c.why && <span className="block text-sm text-brand-700">{c.why}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {popular.length > 0 && (
        <section aria-labelledby="pop-t" className="space-y-2" data-testid="descobrir-populares">
          <Head id="pop-t" title="Populares na região" href="/" more="Ver no feed" />
          <ul className="space-y-2">
            {popular.map((p) => (
              <li key={p.id}>
                <Link href={`/comunidade/${p.id}`} className="card flex items-start gap-3 p-3 hover:border-brand-300" data-testid="descobrir-popular">
                  <Avatar src={p.shop?.logo ?? p.author.avatar} name={p.shop?.name ?? p.author.name} size={40} round />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-stone-900">{p.shop?.name ?? p.author.name}</span>
                    <span className="block text-stone-800">{cutoff(p.body)}</span>
                    <span className="block text-sm text-stone-500">{p.reactions === 1 ? '1 reação' : `${p.reactions} reações`} · {p.comments === 1 ? '1 comentário' : `${p.comments} comentários`}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {filtered && !people.length && !pros.length && !shops.length && !works.length && !popular.length && (
        <p className="card p-5 text-center" data-testid="descobrir-vazio">Nada encontrado com esse filtro ainda. <Link href="/descobrir" className="font-semibold text-brand-700 underline">Ver tudo da cidade</Link></p>
      )}

      <p className="safety flex items-start gap-2 text-sm" data-testid="home-safety">
        <span className="mt-0.5 text-oliva-600"><Glyph d={SHIELD} size={18} /></span>
        <span>Aqui ninguém paga para conseguir emprego, e seu telefone só aparece para quem você aceitar.</span>
      </p>
    </div>
  );
}
