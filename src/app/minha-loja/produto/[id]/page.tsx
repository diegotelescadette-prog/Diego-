import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { ProductForm } from '@/components/commerce/ProductForm';
import { getUser } from '@/lib/data';
import { getProduct } from '@/lib/commerce';
import { createClient } from '@/lib/supabase/server';
import { waLink } from '@/lib/whatsapp';
import { answerInterest, shareProduct } from '../../actions';

export const metadata: Metadata = { title: 'Meu anúncio', robots: { index: false } };
export const dynamic = 'force-dynamic';

const OK: Record<string, string> = {
  novo: 'Anúncio publicado.', salvo: 'Anúncio salvo.',
  aceito: 'Interesse aceito. Agora vocês dois veem o WhatsApp um do outro.', recusado: 'Interesse recusado.',
};
const fmt = (d: string) => new Date(d).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Campo_Grande' });

/** Edição do anúncio, interessados (aceitar ou recusar, contato depois do aceite) e "Publicar na comunidade". */
export default async function MeuProduto({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await getUser();
  if (!user) redirect(`/entrar?next=/minha-loja/produto/${id}`);
  const p = z.string().uuid().safeParse(id).success ? await getProduct(id) : null;
  if (!p || p.ownerId !== user.id) redirect('/minha-loja');
  const supabase = await createClient();
  const { data: rows } = await supabase.rpc('product_interested', { p_product: id });
  const people = (rows ?? []) as { buyer_id: string; buyer_name: string; status: 'pendente' | 'aceito' | 'recusado'; created_at: string }[];
  const contacts = new Map<string, string | null>();
  for (const b of people.filter((x) => x.status === 'aceito')) {
    const { data } = await supabase.rpc('interest_contact', { p_product: id, p_buyer: b.buyer_id });
    contacts.set(b.buyer_id, (data as { buyer_phone: string | null }[] | null)?.[0]?.buyer_phone ?? null);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/minha-loja" className="text-sm font-semibold text-brand-700 underline">Minha loja</Link>
      {sp.ok && OK[sp.ok] && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="product-msg">{OK[sp.ok]}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="product-msg">{sp.erro}</p>}

      <section id="interessados" aria-labelledby="int-t" className="space-y-2">
        <h2 id="int-t" className="text-xl">Interessados</h2>
        {people.length === 0 ? <p className="card p-4">Ninguém mostrou interesse ainda.</p> : (
          <ul className="space-y-2" data-testid="interested">
            {people.map((b) => (
              <li key={b.buyer_id} className="card flex flex-wrap items-center gap-3 p-4" data-testid="interested-person">
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{b.buyer_name}</p>
                  <p className="text-sm text-stone-600">{fmt(b.created_at)} · {b.status === 'pendente' ? 'Aguardando você' : b.status === 'aceito' ? 'Aceito' : 'Recusado'}</p>
                </div>
                {b.status === 'pendente' && (
                  <form action={answerInterest} className="flex gap-2">
                    <input type="hidden" name="produto" value={id} />
                    <input type="hidden" name="comprador" value={b.buyer_id} />
                    <button name="resposta" value="aceitar" className="btn-primary min-h-11 px-4">Aceitar</button>
                    <button name="resposta" value="recusar" className="btn-ghost min-h-11 px-3">Recusar</button>
                  </form>
                )}
                {b.status === 'aceito' && (contacts.get(b.buyer_id)
                  ? <a href={waLink(contacts.get(b.buyer_id)!, `Oi, ${b.buyer_name}! Aqui é da loja, sobre "${p.title}" no Próximo.`)} target="_blank" rel="noopener noreferrer" className="btn-outline min-h-11 px-4" data-testid="buyer-whatsapp">WhatsApp</a>
                  : <span className="text-sm text-stone-600">Sem WhatsApp cadastrado</span>)}
              </li>
            ))}
          </ul>
        )}
      </section>

      {p.status === 'publicado' && (
        <form action={shareProduct} className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <input type="hidden" name="produto" value={id} />
          <p className="text-stone-700">Conte a novidade para a comunidade com um toque.</p>
          <button type="submit" className="btn-outline min-h-11 px-4" data-testid="share-product">Publicar na comunidade</button>
        </form>
      )}

      <section aria-labelledby="edit-t" className="space-y-2">
        <h2 id="edit-t" className="text-xl">Editar anúncio</h2>
        <ProductForm defaults={{
          id: p.id, title: p.title, price: p.priceCents === null ? '' : (p.priceCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: p.priceCents % 100 ? 2 : 0 }).replace(/\./g, ''),
          description: p.description, category: p.category, condition: p.condition, available: p.available, photos: p.photos,
        }} />
      </section>
    </div>
  );
}
