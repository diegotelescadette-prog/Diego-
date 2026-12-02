import type { Metadata } from 'next';
import Link from 'next/link';
import { InstagramLink } from '@/components/InstagramLink';
import { ShareOut } from '@/components/ShareOut';
import { ProductTile } from '@/components/commerce/ProductTile';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { followShop, messageShop, whatsappShop } from '@/app/comercio/actions';
import { getUser } from '@/lib/data';
import { PostCard } from '@/components/PostCard';
import { ShopReviews } from '@/components/commerce/ShopReviews';
import { getShopBySlug, getShopCard, getShopReviews, searchProducts } from '@/lib/commerce';
import { getPosts } from '@/lib/posts';
import { CATEGORY_LABEL, deliveryText } from '@/lib/commerce-shared';
import { recordVisit } from '@/lib/performance';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const s = await getShopBySlug((await params).slug);
  return s ? { title: s.name, description: s.about ?? undefined } : { title: 'Loja indisponível', robots: { index: false } };
}

type Tab = 'produtos' | 'publicacoes' | 'sobre' | 'avaliacoes';
const TAB_LABEL: Record<Tab, string> = { produtos: 'Produtos', publicacoes: 'Publicações', sobre: 'Sobre', avaliacoes: 'Avaliações' };

/**
 * Página da empresa (V5, Fase 4): capa, logo, nome, categoria, bairro, horário, seguidores, Seguir, Mensagem e WhatsApp protegido;
 * abas Produtos, Publicações (novidades da loja), Sobre e Avaliações. O número de WhatsApp nunca vai na página: só sai do servidor no clique, se a loja deixou aberto.
 */
export default async function Loja({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ aba?: string; ok?: string; erro?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const [shop, user] = await Promise.all([getShopBySlug(slug), getUser()]);
  const card = shop && user ? await getShopCard(shop.id) : null;
  if (!shop || shop.status !== 'ativa' || card?.blocked) {
    return (
      <div className="mx-auto max-w-xl card p-6 text-center" data-testid="shop-unavailable">
        <h1 className="text-2xl">Loja indisponível</h1>
        <p className="mt-2 text-stone-700">Ela não existe mais ou está pausada.</p>
        <Link href="/comercio" className="btn-primary mt-4">Voltar ao Comércio</Link>
      </div>
    );
  }
  const [{ items, total }, authored, reviews] = await Promise.all([
    searchProducts({ shop: shop.id, limit: 60 }),
    user ? getPosts({ author: shop.ownerId, limit: 40 }) : Promise.resolve([]),
    user ? getShopReviews(shop.id) : Promise.resolve({ items: [], average: null, total: 0 }),
    user && user.id !== shop.ownerId ? recordVisit(shop.ownerId, 'loja') : null,
  ]);
  const news = authored.filter((p) => p.shop?.id === shop.id);
  const mine = user?.id === shop.ownerId;
  const tabs: Tab[] = ['produtos', ...(news.length ? ['publicacoes' as const] : []), 'sobre', ...(user ? ['avaliacoes' as const] : [])];
  const tab: Tab = tabs.includes(sp.aba as Tab) ? sp.aba as Tab : 'produtos';
  const hidden = <><input type="hidden" name="loja" value={shop.id} /><input type="hidden" name="slug" value={shop.slug} /></>;
  const followers = card?.followers ?? 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="shop-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="shop-msg">{sp.erro}</p>}
      <article className="card overflow-hidden" data-testid="shop-header">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div className="pf-cover" data-testid="shop-cover">{shop.cover && <img src={shop.cover} alt="" />}</div>
        <div className="space-y-3 px-4 pb-5 sm:px-6">
          <div className="pf-avatar" style={{ borderRadius: 20 }}>
            {shop.logo
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={shop.logo} alt="" className="h-24 w-24 rounded-2xl object-cover" />
              : <span className="mod-comercio grid h-24 w-24 place-items-center rounded-2xl text-3xl font-bold" aria-hidden="true">{shop.name.slice(0, 1).toUpperCase()}</span>}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl text-stone-900">{shop.name}</h1>
              {shop.verified && <VerifiedBadge label="Loja verificada" />}
            </div>
            <p className="text-stone-700">{CATEGORY_LABEL[shop.category]} · {shop.neighborhood ?? 'Campo Grande'} · {deliveryText(shop.delivery, shop.pickup)}</p>
            {shop.hours && <p className="text-sm text-stone-600">Horário: {shop.hours}</p>}
            <p className="mt-1 text-sm font-semibold text-stone-800">
              <span data-testid="shop-followers">{followers === 1 ? '1 seguidor' : `${followers} seguidores`}</span>
              {reviews.total > 0 && <> · <Link href={`/comercio/loja/${shop.slug}?aba=avaliacoes`} className="hover:underline" data-testid="shop-rating-head">★ {reviews.average?.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} ({reviews.total})</Link></>}
            </p>
            {shop.about && <p className="mt-2 text-stone-800">{shop.about}</p>}
          </div>
          {mine ? (
            <div className="pf-actions">
              <Link href="/publicar?loja=1" className="btn-primary min-h-11 px-4" data-testid="shop-post">Publicar novidade</Link>
              <Link href="/minha-loja?editar=1" className="btn-outline min-h-11 px-4" data-testid="shop-edit">Editar página</Link>
              <Link href="/desempenho" className="btn-ghost min-h-11 px-4" data-testid="shop-performance">Desempenho</Link>
              {shop.instagram && <InstagramLink handle={shop.instagram} />}
              <ShareOut path={`/comercio/loja/${shop.slug}`} title={`${shop.name} no Ágape`} label="Divulgar a loja" />
            </div>
          ) : user ? (
            <div className="pf-actions">
              <form action={followShop}>{hidden}
                <button name="op" value={card?.following ? 'deixar' : 'seguir'} className={`${card?.following ? 'btn-outline' : 'btn-primary'} min-h-11 px-4`}
                  aria-pressed={!!card?.following} data-testid="shop-follow">{card?.following ? 'Seguindo' : 'Seguir'}</button>
              </form>
              <form action={messageShop}><input type="hidden" name="dona" value={shop.ownerId} /><input type="hidden" name="slug" value={shop.slug} />
                <button className="btn-outline min-h-11 px-4" data-testid="shop-message">Mensagem</button>
              </form>
              {card?.whatsapp && (
                <form action={whatsappShop}>{hidden}
                  <button className="btn-outline min-h-11 px-4" data-testid="shop-whatsapp">WhatsApp</button>
                </form>
              )}
              {shop.instagram && <InstagramLink handle={shop.instagram} />}
              <ShareOut path={`/comercio/loja/${shop.slug}`} title={`${shop.name} no Ágape`} />
            </div>
          ) : (
            <Link href={`/entrar?next=${encodeURIComponent(`/comercio/loja/${shop.slug}`)}`} className="btn-primary min-h-11 w-full px-4">Entrar para seguir e conversar</Link>
          )}
        </div>
        <nav aria-label="Seções da loja" className="pf-tabs" data-testid="shop-tabs">
          {tabs.map((t) => (
            <Link key={t} href={`/comercio/loja/${shop.slug}?aba=${t}`} scroll={false} replace aria-current={tab === t ? 'page' : undefined}>{TAB_LABEL[t]}</Link>
          ))}
        </nav>
        {tab === 'sobre' && (
          <section aria-labelledby="shop-sobre" className="space-y-3 p-4 sm:p-5" data-testid="shop-about">
            <h2 id="shop-sobre" className="sr-only">Sobre</h2>
            {shop.aboutLong ? <p className="whitespace-pre-line text-stone-800">{shop.aboutLong}</p>
              : <p className="text-stone-600">{shop.about ?? 'Sem apresentação ainda.'}</p>}
            <dl className="grid gap-2 text-stone-800 sm:grid-cols-2">
              <div><dt className="text-sm text-stone-500">Categoria</dt><dd>{CATEGORY_LABEL[shop.category]}</dd></div>
              <div><dt className="text-sm text-stone-500">Bairro</dt><dd>{shop.neighborhood ?? 'Sem endereço fixo'}</dd></div>
              {shop.address && <div><dt className="text-sm text-stone-500">Endereço</dt><dd data-testid="shop-address">{shop.address}</dd></div>}
              {shop.hours && <div><dt className="text-sm text-stone-500">Horário</dt><dd>{shop.hours}</dd></div>}
              <div><dt className="text-sm text-stone-500">Como recebe</dt><dd>{deliveryText(shop.delivery, shop.pickup)}</dd></div>
            </dl>
          </section>
        )}
        {tab === 'avaliacoes' && user && (
          <ShopReviews shopId={shop.id} items={reviews.items} average={reviews.average} total={reviews.total} owner={mine} canReview={!mine} />
        )}
      </article>
      {tab === 'publicacoes' && news.length > 0 && (
        <section aria-labelledby="shop-pub" className="mx-auto max-w-2xl space-y-3" data-testid="shop-posts">
          <h2 id="shop-pub" className="sr-only">Publicações</h2>
          {news.map((p) => <PostCard key={p.id} post={p} viewerId={user?.id ?? null} message="" />)}
        </section>
      )}
      {tab === 'produtos' && (items.length > 0 ? (
        <section aria-labelledby="prod-t" data-testid="shop-products">
          <h2 id="prod-t" className="mb-3 text-xl">{total === 1 ? '1 produto' : `${total} produtos`}</h2>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">{items.map((p) => <ProductTile key={p.id} p={p} />)}</ul>
        </section>
      ) : <p className="card p-6 text-center">Esta loja ainda não tem produtos anunciados.</p>)}
    </div>
  );
}
