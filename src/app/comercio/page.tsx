import type { Metadata } from 'next';
import Link from 'next/link';
import { ProductTile } from '@/components/commerce/ProductTile';
import { getNeighborhoods, getPilotCity, getUser } from '@/lib/data';
import { searchProducts } from '@/lib/commerce';
import { COMMERCE_CATEGORIES, CATEGORY_LABEL, isCategory, parsePrice } from '@/lib/commerce-shared';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Comércio' };
export const dynamic = 'force-dynamic';

const PAGE = 24;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

/** Vitrine do Comércio: produtos de lojas de Campo Grande, com filtros de categoria, bairro, entrega e preço. */
export default async function Comercio({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = one(sp.q).slice(0, 60);
  const cat = isCategory(one(sp.categoria)) ? one(sp.categoria) : '';
  const hood = Number(one(sp.bairro)) || undefined;
  const delivery = one(sp.entrega) === '1';
  const min = parsePrice(one(sp.de)) ?? undefined;
  const max = parsePrice(one(sp.ate)) ?? undefined;
  const page = Math.max(1, Math.min(20, Number(one(sp.pagina)) || 1));
  const [city, user] = await Promise.all([getPilotCity(), getUser()]);
  const [hoods, { items, total }, mine] = await Promise.all([
    getNeighborhoods(city.id),
    searchProducts({ q, category: cat, neighborhood: hood, delivery, min: min ?? undefined, max: max ?? undefined, limit: PAGE * page }),
    user ? (await createClient()).from('shops').select('id').eq('owner_id', user.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const filtered = !!(q || cat || hood || delivery || min || max);
  const more = (n: number) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, categoria: cat, bairro: hood ? String(hood) : '', entrega: delivery ? '1' : '', de: one(sp.de), ate: one(sp.ate) })) if (v) u.set(k, v);
    u.set('pagina', String(n));
    return `/comercio?${u}`;
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl text-stone-900">Comércio de {city.name}</h1>
          <p className="text-stone-700">Compre de quem vende perto de você. O contato aparece quando o vendedor aceita o seu interesse.</p>
        </div>
        <Link href={mine.data ? '/minha-loja/produto/novo' : '/minha-loja'} className="btn-primary min-h-11 px-4" data-testid="cta-anunciar">
          {mine.data ? 'Anunciar produto' : 'Criar minha loja'}
        </Link>
      </header>

      <form method="get" action="/comercio" role="search" className="card grid gap-3 p-4 sm:grid-cols-6" data-testid="commerce-filters">
        <div className="sm:col-span-2">
          <label htmlFor="c-q" className="label text-sm">O que você procura?</label>
          <input id="c-q" name="q" defaultValue={q} maxLength={60} className="input" placeholder="Ex.: bolo, cimento, vestido" />
        </div>
        <div>
          <label htmlFor="c-cat" className="label text-sm">Categoria</label>
          <select id="c-cat" name="categoria" defaultValue={cat} className="input">
            <option value="">Todas</option>
            {COMMERCE_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="c-bairro" className="label text-sm">Bairro</label>
          <select id="c-bairro" name="bairro" defaultValue={hood ?? ''} className="input">
            <option value="">Todos</option>
            {hoods.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label htmlFor="c-de" className="label text-sm">De R$</label><input id="c-de" name="de" inputMode="decimal" defaultValue={one(sp.de)} className="input" /></div>
          <div><label htmlFor="c-ate" className="label text-sm">Até R$</label><input id="c-ate" name="ate" inputMode="decimal" defaultValue={one(sp.ate)} className="input" /></div>
        </div>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="entrega" value="1" defaultChecked={delivery} className="h-5 w-5" /> Com entrega</label>
          <button type="submit" className="btn-outline min-h-11 px-4">Filtrar</button>
        </div>
      </form>

      <p className="font-semibold" data-testid="commerce-total" aria-live="polite">
        {total === 1 ? '1 produto' : `${total.toLocaleString('pt-BR')} produtos`}{cat ? ` em ${CATEGORY_LABEL[cat as keyof typeof CATEGORY_LABEL]}` : ''}{q ? ` para “${q}”` : ''}
        {filtered && <> · <Link href="/comercio" className="text-brand-700 underline">Limpar filtros</Link></>}
      </p>
      {items.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="product-list">
          {items.map((p) => <ProductTile key={p.id} p={p} />)}
        </ul>
      ) : (
        <div className="card p-6 text-center" data-testid="commerce-empty">
          <p className="text-lg font-semibold">{filtered ? 'Nenhum produto com esses filtros.' : 'Ainda não há produtos anunciados.'}</p>
          <p className="mt-1 text-stone-700">{filtered ? 'Tente tirar um filtro.' : 'Seja a primeira loja do bairro.'}</p>
        </div>
      )}
      {items.length < total && <Link href={more(page + 1)} scroll={false} className="btn-outline w-full" data-testid="commerce-more">Ver mais produtos</Link>}
      <p className="safety p-4 text-sm">Nunca pague adiantado para quem você não conhece. Combine a entrega em local seguro e denuncie anúncios suspeitos.</p>
    </div>
  );
}
