import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Avatar } from '@/components/Avatar';
import { connectionAction } from '@/app/pessoa/actions';
import { getUser } from '@/lib/data';
import { getConnections } from '@/lib/social';

export const metadata: Metadata = { title: 'Conexões' };
export const dynamic = 'force-dynamic';

/** Pedidos de conexão recebidos (primeiro), as conexões e os pedidos enviados. */
export default async function Conexoes({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const user = await getUser();
  if (!user) redirect('/entrar?next=/conexoes');
  const sp = await searchParams;
  const rows = await getConnections();
  const incoming = rows.filter((r) => r.status === 'pendente' && r.incoming);
  const friends = rows.filter((r) => r.status === 'aceita');
  const sent = rows.filter((r) => r.status === 'pendente' && !r.incoming);
  const hidden = (id: string) => <><input type="hidden" name="pessoa" value={id} /><input type="hidden" name="voltar" value="/conexoes" /></>;
  const who = (r: (typeof rows)[number]) => (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <Avatar src={null} name={r.name} size={44} round />
      <div className="min-w-0">
        <Link href={`/pessoa/${r.user_id}`} className="font-bold hover:underline">{r.name}</Link>
        {r.neighborhood && <p className="text-sm text-stone-600">{r.neighborhood}</p>}
      </div>
    </div>
  );
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-3xl text-stone-900">Conexões</h1>
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">{sp.erro}</p>}
      {rows.length === 0 && (
        <div className="card space-y-2 p-5">
          <p>Você ainda não tem conexões. Conecte-se com vizinhos e profissionais que você conhece: toque no nome de alguém numa publicação e em <strong>Conectar</strong>.</p>
          <Link href="/comunidades" className="btn-outline min-h-11 px-4">Ver comunidades do seu bairro</Link>
        </div>
      )}
      {incoming.length > 0 && (
        <section aria-labelledby="in-t" className="space-y-2">
          <h2 id="in-t" className="text-xl">Pedidos para você</h2>
          <ul className="space-y-2">
            {incoming.map((r) => (
              <li key={r.user_id} className="card flex flex-wrap items-center gap-3 p-4" data-testid="connection-request">
                {who(r)}
                <form action={connectionAction} className="flex gap-2">{hidden(r.user_id)}
                  <button name="op" value="aceitar" className="btn-primary min-h-11 px-4">Aceitar</button>
                  <button name="op" value="recusar" className="btn-ghost min-h-11 px-3">Recusar</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
      {friends.length > 0 && (
        <section aria-labelledby="fr-t" className="space-y-2">
          <h2 id="fr-t" className="text-xl">{friends.length === 1 ? '1 conexão' : `${friends.length} conexões`}</h2>
          <ul className="space-y-2">
            {friends.map((r) => <li key={r.user_id} className="card flex items-center gap-3 p-4" data-testid="connection">{who(r)}</li>)}
          </ul>
        </section>
      )}
      {sent.length > 0 && (
        <section aria-labelledby="se-t" className="space-y-2">
          <h2 id="se-t" className="text-xl">Pedidos que você enviou</h2>
          <ul className="space-y-2">
            {sent.map((r) => (
              <li key={r.user_id} className="card flex flex-wrap items-center gap-3 p-4">
                {who(r)}
                <form action={connectionAction}>{hidden(r.user_id)}<button name="op" value="desfazer" className="btn-ghost min-h-11 px-3">Cancelar</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
