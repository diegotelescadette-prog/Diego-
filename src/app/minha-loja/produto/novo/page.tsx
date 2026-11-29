import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ProductForm } from '@/components/commerce/ProductForm';
import { getUser } from '@/lib/data';
import { getMyShop } from '@/lib/commerce';

export const metadata: Metadata = { title: 'Anunciar produto', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function NovoProduto() {
  const user = await getUser();
  if (!user) redirect('/entrar?next=/minha-loja/produto/novo');
  const shop = await getMyShop(user.id);
  if (!shop) redirect('/minha-loja');
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl text-stone-900">Anunciar produto</h1>
      <ProductForm defaults={{ title: '', price: '', description: '', category: shop.category, condition: 'novo', available: true, photos: [] }} />
    </div>
  );
}
