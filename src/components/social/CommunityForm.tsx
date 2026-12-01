'use client';
import { useActionState } from 'react';
import { createCommunity } from '@/app/comunidades/actions';

const KINDS = [
  ['interesse', 'Interesse em comum', 'Ex.: corrida, leitura, mães do bairro'],
  ['empreendedores', 'Empreendedores', 'Negócio próprio, ideias e parcerias'],
  ['compra_venda', 'Compra e venda', 'Desapegos e ofertas entre vizinhos'],
  ['eventos', 'Eventos', 'Feiras, cultos, encontros e quem vai'],
] as const;

export function CommunityForm() {
  const [state, action, pending] = useActionState(createCommunity, undefined);
  const v: Record<string, string> = { nome: '', sobre: '', tipo: 'aberto', categoria: 'interesse', regras: '', ...(state?.values ?? {}) };
  return (
    <form action={action} className="card space-y-4 p-5" data-testid="community-form">
      {state?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="community-error">{state.error}</p>}
      <div>
        <label htmlFor="c-nome" className="label">Nome do grupo</label>
        <input id="c-nome" name="nome" required minLength={3} maxLength={60} className="input" defaultValue={v.nome} />
      </div>
      <fieldset>
        <legend className="label">Tipo do grupo</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {KINDS.map(([k, l, h]) => (
            <label key={k} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-xl p-2 ring-1 ring-line has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-700">
              <input type="radio" name="categoria" value={k} defaultChecked={v.categoria === k} className="mt-1 h-5 w-5" />
              <span><span className="block font-semibold">{l}</span><span className="block text-sm text-stone-600">{h}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="c-sobre" className="label">Sobre o grupo (opcional)</label>
        <textarea id="c-sobre" name="sobre" rows={3} maxLength={400} className="input" defaultValue={v.sobre} />
      </div>
      <div>
        <label htmlFor="c-regras" className="label">Regras do grupo (opcional)</label>
        <textarea id="c-regras" name="regras" rows={4} maxLength={1000} className="input" defaultValue={v.regras}
          placeholder="Ex.: Respeito sempre. Nada de golpe ou cobrança pelo grupo." />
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
