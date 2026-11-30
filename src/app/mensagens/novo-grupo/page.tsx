import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { GroupForm } from '@/components/social/GroupForm';
import { getUser } from '@/lib/data';
import { getConnections } from '@/lib/social';

export const metadata: Metadata = { title: 'Novo grupo' };
export const dynamic = 'force-dynamic';

/** Cria uma conversa em grupo com as suas conexões. */
export default async function NovoGrupo() {
  const user = await getUser();
  if (!user) redirect('/entrar?next=%2Fmensagens%2Fnovo-grupo');
  const conns = (await getConnections()).filter((c) => c.status === 'aceita');
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/mensagens" className="text-sm font-semibold text-brand-700 underline">Todas as conversas</Link>
      <h1 className="text-3xl text-stone-900">Novo grupo</h1>
      {conns.length < 2 ? (
        <div className="card space-y-2 p-5" data-testid="group-few">
          <p>Para criar um grupo, você precisa de pelo menos duas conexões. Conecte-se com vizinhos, clientes e profissionais que você conhece.</p>
          <Link href="/conexoes" className="btn-outline min-h-11 px-4">Ver minhas conexões</Link>
        </div>
      ) : <GroupForm connections={conns.map((c) => ({ id: c.user_id, name: c.name, neighborhood: c.neighborhood }))} />}
    </div>
  );
}
