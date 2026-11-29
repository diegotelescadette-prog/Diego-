'use client';
import { useActionState } from 'react';
import { createCommunity } from '@/app/comunidades/actions';

export function CommunityForm() {
  const [state, action, pending] = useActionState(createCommunity, undefined);
  const v = state?.values ?? { nome: '', sobre: '', tipo: 'aberto' };
  return (
    <form action={action} className="card space-y-4 p-5" data-testid="community-form">
      {state?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="community-error">{state.error}</p>}
      <div>
        <label htmlFor="c-nome" className="label">Nome do grupo</label>
        <input id="c-nome" name="nome" required minLength={3} maxLength={60} className="input" defaultValue={v.nome} />
      </div>
      <div>
        <label htmlFor="c-sobre" className="label">Sobre o grupo (opcional)</label>
        <textarea id="c-sobre" name="sobre" rows={3} maxLength={400} className="input" defaultValue={v.sobre} />
      </div>
      <fieldset>
        <legend className="label">Quem pode participar</legend>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="tipo" value="aberto" defaultChecked={v.tipo !== 'fechado'} className="h-5 w-5" /> Aberto: qualquer pessoa entra e vê as publicações</label>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="tipo" value="fechado" defaultChecked={v.tipo === 'fechado'} className="h-5 w-5" /> Fechado: você aprova quem entra, e só quem participa vê</label>
      </fieldset>
      <button type="submit" className="btn-primary min-h-12 w-full px-4" disabled={pending}>{pending ? 'Criando…' : 'Criar grupo'}</button>
    </form>
  );
}
