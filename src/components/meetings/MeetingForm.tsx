'use client';
import { useActionState, useState } from 'react';
import { createMeetingAction, type MeetingFormValues } from '@/app/encontros/actions';
import type { MeetingPlaces } from '@/lib/meetings';

/** Formulário de marcar encontro: com quem, tipo, dia e hora, e onde (local público, endereço conferido ou combinado). */
export function MeetingForm({ people, fixed, places, today }: { people: { id: string; name: string }[]; fixed?: { id: string; name: string } | null; places: MeetingPlaces; today: string }) {
  const [state, action, pending] = useActionState(createMeetingAction, undefined);
  const v: MeetingFormValues = state?.values ?? {
    com: fixed?.id ?? '', tipo: 'reuniao', titulo: '', data: '', hora: '', duracao: '60', modo: 'presencial',
    local: 'publico', publico: String(places.public[0]?.id ?? ''), endereco: '', video: '', obs: '',
  };
  const [modo, setModo] = useState(v.modo);
  const [local, setLocal] = useState(v.local);
  return (
    <form action={action} className="card space-y-5 p-5" data-testid="meeting-form">
      {state?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="meeting-error">{state.error}</p>}
      {fixed
        ? <p className="text-stone-800">Com <strong>{fixed.name}</strong><input type="hidden" name="com" value={fixed.id} /></p>
        : (
          <div>
            <label htmlFor="m-com" className="label">Com quem</label>
            <select id="m-com" name="com" required className="input" defaultValue={v.com}>
              <option value="">Escolha uma pessoa</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
      <fieldset>
        <legend className="label">Tipo</legend>
        <div className="flex flex-wrap gap-x-5">
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="tipo" value="reuniao" defaultChecked={v.tipo !== 'visita'} className="h-5 w-5" /> Reunião</label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="tipo" value="visita" defaultChecked={v.tipo === 'visita'} className="h-5 w-5" /> Visita para orçamento</label>
        </div>
      </fieldset>
      <div>
        <label htmlFor="m-titulo" className="label">Assunto</label>
        <input id="m-titulo" name="titulo" required minLength={3} maxLength={120} className="input" defaultValue={v.titulo} placeholder="Ex.: Orçamento do muro" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="m-data" className="label">Dia</label>
          <input id="m-data" name="data" type="date" required min={today} className="input" defaultValue={v.data} />
        </div>
        <div>
          <label htmlFor="m-hora" className="label">Hora</label>
          <input id="m-hora" name="hora" type="time" required className="input" defaultValue={v.hora} />
        </div>
        <div className="col-span-2 sm:col-span-1">
          <label htmlFor="m-dur" className="label">Duração</label>
          <select id="m-dur" name="duracao" className="input" defaultValue={v.duracao}>
            <option value="30">30 minutos</option><option value="60">1 hora</option><option value="90">1 hora e meia</option><option value="120">2 horas</option>
          </select>
        </div>
      </div>
      <fieldset>
        <legend className="label">Como</legend>
        <div className="flex flex-wrap gap-x-5">
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="modo" value="presencial" checked={modo === 'presencial'} onChange={() => setModo('presencial')} className="h-5 w-5" /> Pessoalmente</label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="modo" value="video" checked={modo === 'video'} onChange={() => setModo('video')} className="h-5 w-5" /> Chamada de vídeo</label>
        </div>
      </fieldset>
      {modo === 'presencial' ? (
        <fieldset className="space-y-2">
          <legend className="label">Onde</legend>
          <p className="safety p-3 text-sm">No primeiro encontro, prefira um local público e movimentado. Você pode avisar alguém de confiança depois de marcar.</p>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="local" value="publico" checked={local === 'publico'} onChange={() => setLocal('publico')} className="h-5 w-5" /> Um local público sugerido</label>
          {local === 'publico' && (
            <select name="publico" aria-label="Local público" className="input" defaultValue={v.publico} data-testid="meeting-public-place">
              {places.public.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {places.commercial && (
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="local" value="comercial" checked={local === 'comercial'} onChange={() => setLocal('comercial')} className="h-5 w-5" />
              <span>Meu endereço comercial conferido: {places.commercial}</span>
            </label>
          )}
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="local" value="combinado" checked={local === 'combinado'} onChange={() => setLocal('combinado')} className="h-5 w-5" /> Outro endereço</label>
          {local === 'combinado' && (
            <input name="endereco" aria-label="Endereço" required minLength={5} maxLength={200} className="input" defaultValue={v.endereco} placeholder="Rua, número e bairro" />
          )}
        </fieldset>
      ) : (
        <div>
          <label htmlFor="m-video" className="label">Link da chamada</label>
          <input id="m-video" name="video" type="url" required pattern="https://.*" className="input" defaultValue={v.video} placeholder="https://" />
        </div>
      )}
      <div>
        <label htmlFor="m-obs" className="label">Recado (opcional)</label>
        <textarea id="m-obs" name="obs" rows={2} maxLength={500} className="input" defaultValue={v.obs} />
      </div>
      <button type="submit" className="btn-primary min-h-12 w-full px-4" disabled={pending} data-testid="meeting-submit">{pending ? 'Enviando…' : 'Enviar convite'}</button>
    </form>
  );
}
