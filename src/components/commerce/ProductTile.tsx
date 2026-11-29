import Link from 'next/link';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { deliveryText, priceText } from '@/lib/commerce-shared';
import type { ProductCard } from '@/lib/commerce';

/** Cartão do produto na vitrine: foto, título, preço, loja (com selo), bairro e entrega. */
export function ProductTile({ p }: { p: ProductCard }) {
  return (
    <li>
      <Link href={`/comercio/produto/${p.id}`} className="card block h-full overflow-hidden hover:border-brand-300" data-testid="product-card">
        {p.cover
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={p.cover} alt="" className="aspect-square w-full object-cover" loading="lazy" />
          : <span className="mod-comercio grid aspect-square w-full place-items-center text-sm">Sem foto</span>}
        <span className="block space-y-1 p-3">
          <span className="block font-bold leading-snug text-stone-900">{p.title}</span>
          <span className="block text-lg font-bold text-stone-900" data-testid="product-price">{priceText(p.priceCents)}</span>
          <span className="block text-sm text-stone-600">{p.shopName}{p.neighborhood ? ` · ${p.neighborhood}` : ''}</span>
          <span className="flex flex-wrap items-center gap-2 text-xs">
            {p.verified && <VerifiedBadge label="Loja verificada" />}
            <span className="text-stone-600">{deliveryText(p.delivery, p.pickup)}</span>
            {p.condition === 'usado' && <span className="text-stone-600">· Usado</span>}
            {!p.available && <span className="font-semibold text-stone-700">· Esgotado</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}
