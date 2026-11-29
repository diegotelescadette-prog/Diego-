import type { Metadata } from 'next';
import Link from 'next/link';
import { ProductTile } from '@/components/commerce/ProductTile';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { getShopBySlug, searchProducts } from '@/lib/commerce';
import { CATEGORY_LABEL, deliveryText } from '@/lib/commerce-shared';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const s = await getShopBySlug((await params).slug);
  return s ? { title: s.name, description: s.about ?? undefined } : { title: 'Loja indisponível', robots: { index: false } };
}

/** Página da loja: dados, selo e os produtos à venda. */
export default async function Loja({ params }: { params: Promise<{ slug: string }> }) {
  const shop = await getShopBySlug((await params).slug);
  if (!shop || shop.status !== 'ativa') {
    return (
      <div className="mx-auto max-w-xl card p-6 text-center" data-testid="shop-unavailable">
        <h1 className="text-2xl">Loja indisponível</h1>
        <p className="mt-2 text-stone-700">Ela não existe mais ou está pausada.</p>
        <Link href="/comercio" className="btn-primary mt-4">Voltar ao Comércio</Link>
      </div>
    );
  }
  const { items, total } = await searchProducts({ shop: shop.id, limit: 60 });
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="card flex flex-wrap items-center gap-4 p-5" data-testid="shop-header">
        {shop.logo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={shop.logo} alt="" className="h-20 w-20 rounded-2xl object-cover" />
          : <span className="mod-comercio grid h-20 w-20 place-items-center rounded-2xl text-2xl font-bold" aria-hidden="true">{shop.name.slice(0, 1).toUpperCase()}</span>}
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl text-stone-900">{shop.name}</h1>
          <p className="text-stone-700">{CATEGORY_LABEL[shop.category]} · {shop.neighborhood ?? 'Campo Grande'} · {deliveryText(shop.delivery, shop.pickup)}</p>
          {shop.hours && <p className="text-sm text-stone-600">Horário: {shop.hours}</p>}
        </div>
        {shop.verified && <VerifiedBadge label="Loja verificada" />}
        {shop.about && <p className="w-full text-stone-800">{shop.about}</p>}
      </header>
      {items.length > 0 ? (
        <section aria-labelledby="prod-t">
          <h2 id="prod-t" className="mb-3 text-xl">{total === 1 ? '1 produto' : `${total} produtos`}</h2>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">{items.map((p) => <ProductTile key={p.id} p={p} />)}</ul>
        </section>
      ) : <p className="card p-6 text-center">Esta loja ainda não tem produtos anunciados.</p>}
    </div>
  );
}
