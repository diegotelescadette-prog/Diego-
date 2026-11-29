'use client';
import { useActionState, useState } from 'react';
import { saveEventAction, type EventFormValues } from '@/app/eventos/actions';

/** Formulário de criar (ou corrigir) palestra, curso, oficina ou encontro da comunidade. */
export function EventForm({ initial, neighborhoods, today }: { initial?: Partial<EventFormValues>; neighborhoods: { id: number; name: string }[]; today: string }) {
  const [state, action, pending] = useActionState(saveEventAction, undefined);
  const v: EventFormValues = state?.values ?? {
    id: '', tipo: 'palestra', titulo: '', sobre: '', palestrante: '', data: '', inicio: '', fim_data: '', fim: '', modo: 'presencial',
    local: '', bairro: '', link: '', vagas: '30', preco: '', certificado: 'sim', ...initial,
  };
  const [modo, setModo] = useState(v.modo);
  return (
    <form action={action} className="card space-y-5 p-5" data-testid="event-form">
      {state?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="event-error">{state.error}</p>}
      <input type="hidden" name="id" value={v.id} />
      <div>
        <label htmlFor="e-tipo" className="label">Tipo</label>
        <select id="e-tipo" name="tipo" className="input" defaultValue={v.tipo}>
          <option value="palestra">Palestra</option><option value="curso">Curso</option><option value="oficina">Oficina</option><option value="encontro">Encontro da comunidade</option>
        </select>
      </div>
      <div>
        <label htmlFor="e-titulo" className="label">Título</label>
        <input id="e-titulo" name="titulo" required minLength={5} maxLength={120} className="input" defaultValue={v.titulo} />
      </div>
      <div>
        <label htmlFor="e-sobre" className="label">Sobre o evento</label>
        <textarea id="e-sobre" name="sobre" required minLength={20} maxLength={2000} rows={4} className="input" defaultValue={v.sobre} placeholder="O que a pessoa vai aprender, para quem é, o que levar" />
      </div>
      <div>
        <label htmlFor="e-pal" className="label">Quem apresenta (opcional)</label>
        <input id="e-pal" name="palestrante" maxLength={120} className="input" defaultValue={v.palestrante} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="col-span-2 sm:col-span-2">
          <label htmlFor="e-data" className="label">Dia</label>
          <input id="e-data" name="data" type="date" required min={today} className="input" defaultValue={v.data} />
        </div>
        <div><label htmlFor="e-ini" className="label">Começa</label><input id="e-ini" name="inicio" type="time" required className="input" defaultValue={v.inicio} /></div>
        <div><label htmlFor="e-fim" className="label">Termina</label><input id="e-fim" name="fim" type="time" required className="input" defaultValue={v.fim} /></div>
      </div>
      <details className="text-sm" open={!!v.fim_data}>
        <summary className="min-h-11 cursor-pointer content-center text-stone-700">Termina em outro dia?</summary>
        <label htmlFor="e-fimd" className="label mt-2">Dia em que termina</label>
        <input id="e-fimd" name="fim_data" type="date" min={today} className="input max-w-xs" defaultValue={v.fim_data} />
      </details>
      <fieldset>
        <legend className="label">Onde</legend>
        <div className="flex flex-wrap gap-x-5">
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="modo" value="presencial" checked={modo === 'presencial'} onChange={() => setModo('presencial')} className="h-5 w-5" /> Presencial</label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="modo" value="online" checked={modo === 'online'} onChange={() => setModo('online')} className="h-5 w-5" /> Online</label>
        </div>
      </fieldset>
      {modo === 'presencial' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="e-local" className="label">Endereço</label><input id="e-local" name="local" required minLength={5} maxLength={200} className="input" defaultValue={v.local} /></div>
          <div>
            <label htmlFor="e-bairro" className="label">Bairro</label>
            <select id="e-bairro" name="bairro" className="input" defaultValue={v.bairro}>
              <option value="">Escolha</option>
              {neighborhoods.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <div>
          <label htmlFor="e-link" className="label">Link da transmissão</label>
          <input id="e-link" name="link" type="url" required pattern="https://.*" className="input" defaultValue={v.link} placeholder="https://" />
          <p className="mt-1 text-sm text-stone-600">O link só aparece para quem se inscrever.</p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div><label htmlFor="e-vagas" className="label">Vagas</label><input id="e-vagas" name="vagas" type="number" required min={1} max={5000} className="input" defaultValue={v.vagas} /></div>
        <div><label htmlFor="e-preco" className="label">Valor (vazio = gratuito)</label><input id="e-preco" name="preco" inputMode="decimal" maxLength={10} className="input" defaultValue={v.preco} placeholder="Gratuito" /></div>
      </div>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" name="certificado" value="sim" defaultChecked={v.certificado === 'sim'} className="h-5 w-5" /> Dar certificado de participação para quem fizer check-in
      </label>
      <p className="safety p-3 text-sm">Se o evento for pago, combine o pagamento no local ou por um meio oficial do seu negócio. A equipe confere o evento antes de ele ir ao ar.</p>
      <button type="submit" className="btn-primary min-h-12 w-full px-4" disabled={pending} data-testid="event-submit">{pending ? 'Enviando…' : 'Enviar para aprovação'}</button>
    </form>
  );
}
