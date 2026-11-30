'use client';
import { useActionState } from 'react';
import { createGroup } from '@/app/mensagens/actions';
import { SubmitButton } from '@/components/SubmitButton';

export function GroupForm({ connections }: { connections: { id: string; name: string; neighborhood: string | null }[] }) {
  const [state, action] = useActionState(createGroup, undefined);
  return (
    <form action={action} className="card space-y-4 p-5" data-testid="group-form">
      {state?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">{state.error}</p>}
      <div>
        <label htmlFor="g-name" className="label">Nome do grupo</label>
        <input id="g-name" name="title" className="input" minLength={2} maxLength={60} required placeholder="Ex.: Vizinhos da rua 7" />
      </div>
      <fieldset>
        <legend className="label">Quem participa (só suas conexões, até 30)</legend>
        <ul className="divide-y divide-line">
          {connections.map((c) => (
            <li key={c.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1">
                <input type="checkbox" name="member" value={c.id} className="h-5 w-5" />
                <span>{c.name}{c.neighborhood && <span className="text-sm text-stone-600"> · {c.neighborhood}</span>}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <p className="text-sm text-stone-600">Todos no grupo veem as mensagens e o nome público de quem escreve. O telefone de ninguém aparece.</p>
      <SubmitButton>Criar grupo</SubmitButton>
    </form>
  );
}
