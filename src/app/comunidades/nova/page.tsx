import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CommunityForm } from '@/components/social/CommunityForm';
import { getUser } from '@/lib/data';

export const metadata: Metadata = { title: 'Criar grupo' };
export const dynamic = 'force-dynamic';

export default async function NovaComunidade() {
  const user = await getUser();
  if (!user) redirect('/entrar?next=/comunidades/nova');
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-3xl text-stone-900">Criar grupo</h1>
      <p className="text-stone-700">Um grupo de interesse, de empreendedores, de compra e venda ou de eventos. Você administra: escreve as regras, aprova quem pede para entrar (nos fechados), nomeia moderadores e pode ocultar publicações.</p>
      <CommunityForm />
    </div>
  );
}
