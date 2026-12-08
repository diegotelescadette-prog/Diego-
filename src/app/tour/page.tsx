import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Tour } from '@/components/Tour';
import { getUser } from '@/lib/data';

export const metadata: Metadata = { title: 'Conheça o app' };
export const dynamic = 'force-dynamic';

/** Rever o tour de boas-vindas (link em Minha conta). */
export default async function TourPage() {
  if (!(await getUser())) redirect('/entrar?next=/tour');
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="sr-only">Conheça o Ágape</h1>
      <Tour finishHref="/" finishLabel="Ir para o início" />
    </div>
  );
}
