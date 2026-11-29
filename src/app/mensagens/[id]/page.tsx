import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Chat } from '@/components/social/Chat';
import { getUser } from '@/lib/data';
import { getConversation } from '@/lib/social';

export const metadata: Metadata = { title: 'Conversa' };
export const dynamic = 'force-dynamic';

export default async function Conversa({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/mensagens/${id}`)}`);
  const c = await getConversation(id);
  if (!c) notFound();
  const name = c.other?.name ?? 'Pessoa da comunidade';
  const blocked = !c.other || c.other.state === 'bloqueado';
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Link href="/mensagens" className="text-sm font-semibold text-brand-700 underline">Todas as conversas</Link>
        {c.otherId && c.other && (
          <span className="flex gap-3">
            {!blocked && <Link href={`/encontros/novo?com=${c.otherId}`} className="text-sm font-semibold text-brand-700 underline" data-testid="chat-encontro">Marcar encontro</Link>}
            <Link href={`/pessoa/${c.otherId}`} className="text-sm font-semibold text-brand-700 underline">Ver perfil</Link>
          </span>
        )}
      </div>
      <h1 className="text-2xl text-stone-900">{name}</h1>
      <Chat conversation={c.id} initial={c.messages} otherName={name} blocked={blocked} />
    </div>
  );
}
