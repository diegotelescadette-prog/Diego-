import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { getUser } from '@/lib/data';
import { getProduct } from '@/lib/commerce';
import { CATEGORY_LABEL, REPORT_REASONS, deliveryText, priceText } from '@/lib/commerce-shared';
import { createClient } from '@/lib/supabase/server';
import { waLink } from '@/lib/whatsapp';
import { reportProduct, showInterest } from '../../actions';

export const dynamic = 'force-dynamic';

const load = async (id: string) => (z.string().uuid().safeParse(id).success ? getProduct(id) : null);

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const p = await load((await params).id);
  return p ? { title: p.title, description: p.description.slice(0, 160) || undefined } : { title: 'Produto indisponível', robots: { index: false } };
}

const OK: Record<string, string> = {
  interesse: 'Pronto! Avisamos a loja. Quando ela aceitar, o WhatsApp dela aparece aqui.',
  denuncia: 'Denúncia enviada. A equipe vai analisar.',
};

/** Página do produto: fotos, preço, loja com selo, "Tenho interesse" e denúncia. */
export default async function Produto({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [p, user] = await Promise.all([load(id), getUser()]);
  if (!p || !user || (p.status === 'removido' && p.ownerId !== user.id)) {
    return (
      <div className="mx-auto max-w-xl card p-6 text-center" data-testid="product-unavailable">
        <h1 className="text-2xl">Produto indisponível</h1>
        <p className="mt-2 text-stone-700">O anúncio saiu do ar ou a loja está pausada.</p>
        <Link href="/comercio" className="btn-primary mt-4">Voltar ao Comércio</Link>
      </div>
    );
  }
  const mine = p.ownerId === user.id;
  const supabase = await createClient();
  const { data: interest } = mine ? { data: null } : await supabase.from('product_interests').select('status').eq('product_id', p.id).eq('buyer_id', user.id).maybeSingle();
  const { data: contact } = interest?.status === 'aceito' ? await supabase.rpc('interest_contact', { p_product: p.id, p_buyer: user.id }) : { data: null };
  const seller = (contact as { seller_phone: string | null; seller_name: string }[] | null)?.[0];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/comercio" className="text-sm font-semibold text-brand-700 underline">Voltar ao Comércio</Link>
      {sp.ok && OK[sp.ok] && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="product-msg">{OK[sp.ok]}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="product-msg">{sp.erro}</p>}
      <div className="grid gap-5 md:grid-cols-2">
        <section aria-label="Fotos do produto" className="space-y-2">
          {p.photos.length > 0 ? (
            <>
              <ul className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 md:mx-0 md:grid md:overflow-visible md:px-0" data-testid="product-photos">
                {p.photos.map((ph, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <li key={ph.path} className={`shrink-0 snap-center ${p.photos.length > 1 ? 'w-[85%]' : 'w-full'} md:w-full`}><img src={ph.url} loading={i ? 'lazy' : undefined} decoding="async" alt={`${p.title}, foto ${i + 1}`} className="aspect-square w-full rounded-2xl object-cover" /></li>
                ))}
              </ul>
              {p.photos.length > 1 && <p className="text-sm text-stone-600 md:hidden">{p.photos.length} fotos. Arraste para o lado para ver todas.</p>}
            </>
          ) : <p className="mod-comercio grid aspect-square place-items-center rounded-2xl">Sem foto</p>}
        </section>
        <section className="space-y-4">
          <div>
            <h1 className="text-3xl text-stone-900">{p.title}</h1>
            <p className="mt-1 text-2xl font-bold text-stone-900" data-testid="product-price">{priceText(p.priceCents)}</p>
            <p className="mt-1 text-sm text-stone-600">{CATEGORY_LABEL[p.category]} · {p.condition === 'novo' ? 'Novo' : 'Usado'}{p.available ? '' : ' · Esgotado'}</p>
          </div>
          <Link href={`/comercio/loja/${p.shopSlug}`} className="card flex items-center justify-between gap-3 p-4 hover:border-brand-300" data-testid="product-shop">
            <span>
              <span className="block font-bold">{p.shopName}</span>
              <span className="block text-sm text-stone-600">{p.neighborhood ?? 'Campo Grande'} · {deliveryText(p.delivery, p.pickup)}</span>
            </span>
            {p.verified && <VerifiedBadge label="Loja verificada" />}
          </Link>
          {p.description && <p className="whitespace-pre-line text-stone-800">{p.description}</p>}

          {mine ? (
            <div className="card space-y-2 p-4">
              {p.status === 'removido' && <p className="font-semibold">Este anúncio está fora do ar{p.removedNote ? `: ${p.removedNote}` : ''}.</p>}
              <Link href={`/minha-loja/produto/${p.id}`} className="btn-primary min-h-11 w-full px-4">Editar e ver interessados</Link>
            </div>
          ) : seller ? (
            <div className="card space-y-2 p-4" data-testid="seller-contact">
              <p className="font-semibold">A loja aceitou o seu interesse.</p>
              {seller.seller_phone
                ? <a href={waLink(seller.seller_phone, `Oi! Vi "${p.title}" no Comércio do Próximo e tenho interesse.`)} target="_blank" rel="noopener noreferrer" className="btn-primary min-h-12 w-full px-4">Falar com {seller.seller_name} no WhatsApp</a>
                : <p>A loja ainda não tem WhatsApp cadastrado.</p>}
            </div>
          ) : interest ? (
            <p className="card p-4" data-testid="interest-status">{interest.status === 'recusado' ? 'A loja não pôde atender este pedido agora.' : 'Interesse enviado. Aguardando a loja aceitar.'}</p>
          ) : p.available ? (
            <form action={showInterest}>
              <input type="hidden" name="produto" value={p.id} />
              <button type="submit" className="btn-primary min-h-12 w-full px-4" data-testid="cta-interesse">Tenho interesse</button>
              <p className="mt-2 text-sm text-stone-600">A loja recebe o seu nome público. O telefone dos dois só aparece se ela aceitar.</p>
            </form>
          ) : <p className="card p-4">Produto esgotado no momento.</p>}

          <p className="safety p-3 text-sm">Não pague adiantado. Combine a entrega ou a retirada em local seguro.</p>

          {!mine && (
            <details id="denunciar" className="card p-4">
              <summary className="cursor-pointer font-semibold">Denunciar anúncio</summary>
              <form action={reportProduct} className="mt-3 space-y-3" data-testid="report-form">
                <input type="hidden" name="produto" value={p.id} />
                <fieldset className="space-y-1">
                  <legend className="sr-only">Motivo</legend>
                  {REPORT_REASONS.map((r) => (
                    <label key={r.key} className="flex min-h-11 items-center gap-2"><input type="radio" name="motivo" value={r.key} required className="h-5 w-5" /> {r.label}</label>
                  ))}
                </fieldset>
                <label className="block"><span className="label">Detalhes (opcional)</span><textarea name="detalhes" rows={2} maxLength={500} className="input" /></label>
                <button type="submit" className="btn-outline min-h-11 px-4">Enviar denúncia</button>
              </form>
            </details>
          )}
        </section>
      </div>
    </div>
  );
}
