import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ShopForm } from '@/components/commerce/ShopForm';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { getNeighborhoods, getPilotCity, getUser } from '@/lib/data';
import { getMyProducts, getMyShop } from '@/lib/commerce';
import { priceText } from '@/lib/commerce-shared';
import { setProductState } from './actions';

export const metadata: Metadata = { title: 'Minha loja', robots: { index: false } };
export const dynamic = 'force-dynamic';

const OK: Record<string, string> = {
  loja: 'Loja salva.', disponivel: 'Produto marcado como disponível.', esgotado: 'Produto marcado como esgotado.',
  tirar: 'Anúncio tirado do ar.', voltar: 'Anúncio de volta no ar.',
};

/** Minha loja: cadastro da loja, anúncios (disponível, esgotado, tirar do ar) e interessados. */
export default async function MinhaLoja({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string; editar?: string }> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect('/entrar?next=/minha-loja');
  const city = await getPilotCity();
  const [shop, hoods] = await Promise.all([getMyShop(user.id), getNeighborhoods(city.id)]);
  const bairros = hoods.map((h) => ({ id: h.id, name: h.name }));

  if (!shop || sp.editar === '1') {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <h1 className="text-2xl text-stone-900">{shop ? 'Editar loja' : 'Criar minha loja'}</h1>
        {!shop && <p className="text-stone-700">Anuncie o que você vende em Campo Grande: comida caseira, artesanato, material de construção, usados e mais. É grátis.</p>}
        <ShopForm editing={!!shop} bairros={bairros} defaults={{
          nome: shop?.name ?? '', categoria: shop?.category ?? '', bairro: shop?.neighborhoodId ? String(shop.neighborhoodId) : '',
          horario: shop?.hours ?? '', sobre: shop?.about ?? '', entrega: shop?.delivery ?? false, retirada: shop?.pickup ?? true, logo: shop?.logo ?? null,
          sobre_longo: shop?.aboutLong ?? '', endereco: shop?.address ?? '', instagram: shop?.instagram ? `@${shop.instagram}` : '', whatsapp: shop?.whatsappOpen ?? false, capa: shop?.cover ?? null,
        }} />
        {shop && <Link href="/minha-loja" className="font-semibold text-brand-700 underline">Voltar</Link>}
      </div>
    );
  }
  const products = await getMyProducts(shop.id);
  const pending = products.reduce((n, p) => n + p.pending, 0);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {sp.ok && OK[sp.ok] && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="shop-msg">{OK[sp.ok]}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="shop-msg">{sp.erro}</p>}
      <header className="card flex flex-wrap items-center gap-4 p-5" data-testid="my-shop">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl text-stone-900">{shop.name}</h1>
          <p className="text-sm text-stone-600">{shop.status === 'pausada' ? `Loja pausada pela equipe${shop.removedNote ? `: ${shop.removedNote}` : ''}.` : 'Loja no ar.'}</p>
        </div>
        {shop.verified ? <VerifiedBadge label="Loja verificada" /> : <Link href="/vagas/verificacao" className="text-sm font-semibold text-brand-700 underline">Pedir o selo Verificado</Link>}
        <div className="flex w-full flex-wrap gap-2">
          <Link href="/minha-loja/produto/novo" className="btn-primary min-h-11 px-4" data-testid="cta-novo-produto">Anunciar produto</Link>
          <Link href={`/comercio/loja/${shop.slug}`} className="btn-outline min-h-11 px-4">Ver minha loja</Link>
          <Link href="/minha-loja?editar=1" className="btn-ghost min-h-11 px-4">Editar loja</Link>
        </div>
      </header>
      {pending > 0 && <p className="card p-4 font-semibold" data-testid="pending-interests">{pending === 1 ? '1 pessoa mostrou interesse' : `${pending} pessoas mostraram interesse`} e aguarda a sua resposta.</p>}

      <section aria-labelledby="anuncios-t">
        <h2 id="anuncios-t" className="mb-3 text-xl">Meus anúncios</h2>
        {products.length === 0 ? <p className="card p-5">Você ainda não anunciou. Toque em “Anunciar produto” para começar.</p> : (
          <ul className="space-y-2" data-testid="my-products">
            {products.map((p) => (
              <li key={p.id} className="card flex flex-wrap items-center gap-3 p-4" data-testid="my-product">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  <Link href={`/minha-loja/produto/${p.id}`} className="font-bold hover:underline">{p.title}</Link>
                  <p className="text-sm text-stone-600">
                    {priceText(p.price_cents)} · {p.status === 'removido' ? (p.removed_note ? `Removido pela equipe: ${p.removed_note}` : 'Fora do ar') : p.available ? 'Disponível' : 'Esgotado'}
                    {p.pending > 0 && <> · <strong>{p.pending} interesse{p.pending > 1 ? 's' : ''} novo{p.pending > 1 ? 's' : ''}</strong></>}
                  </p>
                </div>
                <form action={setProductState} className="flex flex-wrap gap-2">
                  <input type="hidden" name="produto" value={p.id} />
                  {p.status === 'publicado' ? (
                    <>
                      <button name="acao" value={p.available ? 'esgotado' : 'disponivel'} className="btn-outline min-h-10 px-3 text-sm">{p.available ? 'Marcar esgotado' : 'Marcar disponível'}</button>
                      <button name="acao" value="tirar" className="btn-ghost min-h-10 px-3 text-sm">Tirar do ar</button>
                    </>
                  ) : !p.removed_note && <button name="acao" value="voltar" className="btn-outline min-h-10 px-3 text-sm">Voltar a anunciar</button>}
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
