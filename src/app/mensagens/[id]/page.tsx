import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Chat } from '@/components/social/Chat';
import { SubmitButton } from '@/components/SubmitButton';
import { getUser } from '@/lib/data';
import { getConnections, getConversation } from '@/lib/social';
import { groupAction } from '../actions';

export const metadata: Metadata = { title: 'Conversa' };
export const dynamic = 'force-dynamic';

export default async function Conversa({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/mensagens/${id}`)}`);
  const c = await getConversation(id);
  if (!c) notFound();
  const group = c.info.is_group;
  const name = group ? c.info.title ?? 'Grupo' : c.other?.name ?? 'Pessoa da comunidade';
  const blocked = !group && (!c.other || c.other.state === 'bloqueado');
  const inGroup = new Set(c.info.members.map((m) => m.id));
  const addable = group && c.info.admin ? (await getConnections()).filter((x) => x.status === 'aceita' && !inGroup.has(x.user_id)) : [];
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
      <h1 className="text-2xl text-stone-900" data-testid="chat-title">{name}</h1>
      {(sp.ok || sp.erro) && <p role={sp.erro ? 'alert' : 'status'} className={`rounded-xl p-3 ${sp.erro ? 'bg-red-50 text-red-900' : 'bg-brand-50 text-brand-900'}`} data-testid="group-msg">{sp.erro ?? sp.ok}</p>}
      {group && (
        <details className="card p-4" data-testid="group-info">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-stone-900">{c.info.members.length} pessoas no grupo</summary>
          <ul className="mt-2 divide-y divide-line">
            {c.info.members.map((m) => (
              <li key={m.id} className="flex min-h-11 items-center justify-between gap-2 py-1" data-testid="group-member">
                <span>{m.me ? 'Você' : <Link href={`/pessoa/${m.id}`} className="hover:underline">{m.name}</Link>}{m.admin && <span className="text-sm text-stone-600"> · administra</span>}</span>
                {c.info.admin && !m.me && (
                  <form action={groupAction}>
                    <input type="hidden" name="conv" value={c.id} /><input type="hidden" name="user" value={m.id} />
                    <SubmitButton className="btn-ghost min-h-11 px-3 text-sm" name="op" value="tirar">Tirar</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
          {c.info.admin && addable.length > 0 && (
            <form action={groupAction} className="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="conv" value={c.id} />
              <div className="min-w-0 flex-1">
                <label htmlFor="g-add" className="label">Adicionar conexão</label>
                <select id="g-add" name="user" className="input">{addable.map((x) => <option key={x.user_id} value={x.user_id}>{x.name}</option>)}</select>
              </div>
              <SubmitButton className="btn-outline min-h-11 px-4" name="op" value="adicionar">Adicionar</SubmitButton>
            </form>
          )}
          {c.info.admin && (
            <form action={groupAction} className="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="conv" value={c.id} />
              <div className="min-w-0 flex-1">
                <label htmlFor="g-title" className="label">Nome do grupo</label>
                <input id="g-title" name="title" className="input" defaultValue={c.info.title ?? ''} minLength={2} maxLength={60} required />
              </div>
              <SubmitButton className="btn-outline min-h-11 px-4" name="op" value="renomear">Salvar nome</SubmitButton>
            </form>
          )}
          <form action={groupAction} className="mt-3">
            <input type="hidden" name="conv" value={c.id} />
            <SubmitButton className="btn-ghost min-h-11 px-3 text-red-800" name="op" value="sair">Sair do grupo</SubmitButton>
          </form>
        </details>
      )}
      <Chat conversation={c.id} initial={c.messages} otherName={name} blocked={blocked} isGroup={group} />
    </div>
  );
}
