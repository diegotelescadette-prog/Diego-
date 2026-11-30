import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Avatar } from '@/components/Avatar';
import { getUser } from '@/lib/data';
import { timeAgo } from '@/lib/posts-shared';
import { getInbox } from '@/lib/social';

export const metadata: Metadata = { title: 'Mensagens' };
export const dynamic = 'force-dynamic';

/** Caixa de entrada: conversas 1:1 e grupos, as mais recentes primeiro, com o número de não lidas. */
export default async function Mensagens({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect('/entrar?next=/mensagens');
  const rows = await getInbox();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-3xl text-stone-900">Mensagens</h1>
        <Link href="/mensagens/novo-grupo" className="btn-outline min-h-11 px-4" data-testid="new-group">Novo grupo</Link>
      </div>
      {sp.ok && <p role="status" className="rounded-xl bg-brand-50 p-3 text-brand-900">{sp.ok}</p>}
      {rows.length === 0 ? (
        <div className="card space-y-2 p-5">
          <p>Nenhuma conversa ainda. Você pode mandar mensagem para suas conexões, para profissionais e para quem aceitou seu interesse no Comércio.</p>
          <Link href="/conexoes" className="btn-outline min-h-11 px-4">Ver minhas conexões</Link>
        </div>
      ) : (
        <ul className="space-y-2" data-testid="inbox">
          {rows.map((r) => (
            <li key={r.conversation_id}>
              <Link href={`/mensagens/${r.conversation_id}`} className={`card flex items-center gap-3 p-4 hover:border-brand-300${r.unread ? ' ring-2 ring-brand-300' : ''}`} data-testid="inbox-row">
                <Avatar src={null} name={r.other_name} size={44} round />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-bold text-stone-900">{r.other_name}{r.is_group && <span className="font-normal text-stone-600"> · grupo de {r.members}</span>}</span>
                    <span className="shrink-0 text-xs text-stone-600">{timeAgo(r.last_at)}</span>
                  </span>
                  <span className="block truncate text-sm text-stone-700">{r.last_mine ? 'Você: ' : r.last_sender ? `${r.last_sender}: ` : ''}{r.last_body}</span>
                </span>
                {r.unread > 0 && <span className="bell-count static" data-testid="inbox-unread" aria-label={`${r.unread} não lidas`}>{r.unread > 9 ? '9+' : r.unread}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
