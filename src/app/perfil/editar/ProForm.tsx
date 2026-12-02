'use client';
import Link from 'next/link';
import { useActionState, useRef, useState, useTransition } from 'react';
import { Field } from '@/components/Field';
import { PRO_LIMITS } from '@/lib/public-profile-shared';
import { removeCover, savePublicProfile, type ProState } from './actions';

export interface ProFormInitial {
  headline: string; about: string; instagram: string; cover: string | null; openToWork: boolean; workRoles: string[];
  showExperience: boolean; showEducation: boolean; showSkills: boolean;
}
export interface ResumeSummary { exists: boolean; experiences: number; education: number; skills: number }

/** Capa do perfil: escolher, trocar ou tirar. A imagem é cortada em faixa larga e perde a localização. */
function CoverPicker({ initial }: { initial: string | null }) {
  const [url, setUrl] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, start] = useTransition();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2" data-testid="cover-picker">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <div className="pf-cover rounded-2xl">{url && <img src={url} alt="Sua capa" data-testid="cover-img" />}</div>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Escolher a capa" data-testid="cover-input"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true); setMsg(null);
          try {
            const fd = new FormData(); fd.set('file', f); fd.set('kind', 'cover');
            const res = await fetch('/api/upload', { method: 'POST', body: fd });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error ?? 'Falha ao enviar');
            setUrl(data.url); setMsg('Capa atualizada.');
          } catch (err) { setMsg((err as Error).message); } finally { setBusy(false); e.target.value = ''; }
        }} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-outline min-h-11 px-4" onClick={() => ref.current?.click()} disabled={busy}>{busy ? 'Enviando…' : url ? 'Trocar capa' : 'Pôr uma capa'}</button>
        {url && <button type="button" className="btn-ghost min-h-11 px-4" onClick={() => start(async () => { await removeCover(); setUrl(null); setMsg('Capa tirada.'); })}>Tirar capa</button>}
      </div>
      <p className="hint">Uma foto larga: seu trabalho, sua loja, sua cidade. Sem localização, até 8 MB.</p>
      {msg && <p role="status" className="text-sm text-stone-700" data-testid="cover-msg">{msg}</p>}
    </div>
  );
}

function Toggle({ name, label, hint, checked, disabled, testid }: { name: string; label: string; hint: string; checked: boolean; disabled?: boolean; testid: string }) {
  return (
    <label className={`flex min-h-11 items-start gap-3 ${disabled ? 'opacity-60' : ''}`}>
      <input type="checkbox" name={name} defaultChecked={checked} disabled={disabled} className="mt-1 h-5 w-5 flex-none" data-testid={testid} />
      <span><span className="block font-semibold text-stone-900">{label}</span><span className="block text-sm text-stone-600">{hint}</span></span>
    </label>
  );
}

export function ProForm({ initial, resume, profileHref }: { initial: ProFormInitial; resume: ResumeSummary; profileHref: string }) {
  const [state, action, pending] = useActionState<ProState, FormData>(savePublicProfile, {});
  const [open, setOpen] = useState(initial.openToWork);
  const err = state.errors ?? {};
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return (
    <div className="space-y-5">
      <section className="card space-y-3 p-5" aria-labelledby="capa-t">
        <h2 id="capa-t" className="text-xl">Capa</h2>
        <CoverPicker initial={initial.cover} />
      </section>
      <form action={action} className="space-y-5" noValidate data-testid="pro-form">
        {state.message && <p role={state.ok ? 'status' : 'alert'} className={`rounded-xl p-3 ${state.ok ? 'bg-sage text-stone-900' : 'bg-red-50 text-red-900'}`} data-testid="pro-msg">
          {state.message}{state.ok && <> <Link href={profileHref} className="font-semibold underline">Ver meu perfil</Link></>}
        </p>}
        <section className="card space-y-4 p-5" aria-labelledby="apr-t">
          <h2 id="apr-t" className="text-xl">Apresentação</h2>
          <Field id="headline" label="Sua frase profissional" error={err.headline} hint="Ex.: Eletricista residencial há 10 anos · Auxiliar administrativa · Confeiteira">
            <input id="headline" name="headline" className="input" maxLength={PRO_LIMITS.headline} defaultValue={initial.headline} />
          </Field>
          <Field id="about" label="Sobre você" error={err.about} hint="O que você faz, como trabalha e o que procura">
            <textarea id="about" name="about" className="input" rows={5} maxLength={PRO_LIMITS.about} defaultValue={initial.about} />
          </Field>
          <Field id="instagram" label="Seu Instagram (opcional)" error={err.instagram} hint="Só o @, por exemplo @maria.doces. Aparece no seu perfil para quem tem conta.">
            <input id="instagram" name="instagram" className="input" maxLength={60} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="@seuinstagram" defaultValue={initial.instagram ? `@${initial.instagram}` : ''} data-testid="pro-instagram" />
          </Field>
        </section>
        <section className="card space-y-4 p-5" aria-labelledby="trab-t">
          <h2 id="trab-t" className="text-xl">Trabalho</h2>
          <label className="flex min-h-11 items-start gap-3">
            <input type="checkbox" name="open_to_work" checked={open} onChange={(e) => setOpen(e.target.checked)} className="mt-1 h-5 w-5 flex-none" data-testid="pro-open" />
            <span><span className="block font-semibold text-stone-900">Estou aberto a trabalho</span>
              <span className="block text-sm text-stone-600">Mostra o selo verde no seu perfil. Quem contrata chama você por mensagem, sem ver seu telefone.</span></span>
          </label>
          {open && (
            <Field id="work_roles" label="Que trabalho você procura?" error={err.work_roles} hint="Até 3, separados por vírgula. Ex.: Vendedora, Caixa, Atendente">
              <input id="work_roles" name="work_roles" className="input" defaultValue={initial.workRoles.join(', ')} />
            </Field>
          )}
        </section>
        <section className="card space-y-3 p-5" aria-labelledby="cv-t" data-testid="pro-resume">
          <h2 id="cv-t" className="text-xl">Do seu currículo, mostrar no perfil</h2>
          {resume.exists ? (
            <p className="text-sm text-stone-600">Só aparece o que você ligar. Telefone, e-mail, nome completo e referências nunca aparecem no perfil. <Link href="/curriculo" className="font-semibold text-brand-700 underline">Editar currículo</Link></p>
          ) : (
            <p className="rounded-xl bg-sage p-3 text-sm text-stone-800">Você ainda não tem currículo. <Link href="/curriculo" className="font-semibold underline">Fazer meu currículo</Link> e depois volte aqui para escolher o que mostrar.</p>
          )}
          <Toggle name="show_experience" label="Experiência profissional" hint={resume.exists ? n(resume.experiences, 'experiência', 'experiências') : 'Do currículo'} checked={initial.showExperience} disabled={!resume.exists} testid="pro-show-exp" />
          <Toggle name="show_education" label="Formação, cursos e certificações" hint={resume.exists ? n(resume.education, 'formação ou certificação', 'formações e certificações') : 'Do currículo'} checked={initial.showEducation} disabled={!resume.exists} testid="pro-show-edu" />
          <Toggle name="show_skills" label="Habilidades" hint={resume.exists ? n(resume.skills, 'habilidade', 'habilidades') : 'Do currículo'} checked={initial.showSkills} disabled={!resume.exists} testid="pro-show-skills" />
        </section>
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={pending}>{pending ? 'Salvando…' : 'Salvar perfil'}</button>
      </form>
    </div>
  );
}
