'use client';
import { useActionState, useState } from 'react';
import { updateCommunity } from '@/app/comunidades/actions';
import { shrinkImage } from '@/lib/shrink-image';

type Pic = { path: string; url: string } | null;

/** Edição do grupo pelo administrador. Foto e capa sobem antes e o caminho vai com o formulário. */
export function CommunityEditForm({ id, slug, about, rules, open, canClose, photo, cover }: {
  id: string; slug: string; about: string; rules: string; open: boolean; canClose: boolean; photo: string | null; cover: string | null;
}) {
  const [state, action, pending] = useActionState(updateCommunity, undefined);
  const [pic, setPic] = useState<Pic>(null);
  const [cov, setCov] = useState<Pic>(null);
  const [drop, setDrop] = useState({ foto: false, capa: false });
  const [busy, setBusy] = useState(false);
  const [upErr, setUpErr] = useState<string | null>(null);

  async function upload(e: React.ChangeEvent<HTMLInputElement>, kind: 'cphoto' | 'ccover') {
    const file = e.target.files?.[0];
    if (!file) return;
    setUpErr(null); setBusy(true);
    const fd = new FormData();
    fd.append('file', await shrinkImage(file)); fd.append('kind', kind);
    const res = await fetch('/api/upload', { method: 'POST', body: fd }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !out.path) { setUpErr(out.error ?? 'Não deu para enviar a imagem.'); return; }
    if (kind === 'cphoto') { setPic({ path: out.path, url: out.url }); setDrop({ ...drop, foto: false }); }
    else { setCov({ path: out.path, url: out.url }); setDrop({ ...drop, capa: false }); }
  }
  const shownPic = drop.foto ? null : pic?.url ?? photo;
  const shownCov = drop.capa ? null : cov?.url ?? cover;

  return (
    <form action={action} className="card space-y-4 p-5" data-testid="community-edit-form">
      <input type="hidden" name="comunidade" value={id} /><input type="hidden" name="slug" value={slug} />
      {state?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="community-error">{state.error}</p>}
      <div>
        <label htmlFor="ce-capa" className="label">Capa</label>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {shownCov && <img src={shownCov} alt="" className="mb-2 aspect-[3/1] w-full rounded-2xl object-cover" data-testid="community-cover-preview" />}
        <div className="flex flex-wrap items-center gap-3">
          <input id="ce-capa" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => upload(e, 'ccover')} className="text-sm" data-testid="community-cover-input" />
          {shownCov && <button type="button" className="btn-ghost min-h-11 px-3" onClick={() => { setCov(null); setDrop({ ...drop, capa: true }); }}>Tirar capa</button>}
        </div>
        <input type="hidden" name="capa" value={cov?.path ?? ''} /><input type="hidden" name="tirar_capa" value={drop.capa ? '1' : ''} />
      </div>
      <div>
        <label htmlFor="ce-foto" className="label">Foto do grupo</label>
        <div className="flex flex-wrap items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {shownPic && <img src={shownPic} alt="" className="h-16 w-16 rounded-2xl object-cover" />}
          <input id="ce-foto" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => upload(e, 'cphoto')} className="text-sm" data-testid="community-photo-input" />
          {shownPic && <button type="button" className="btn-ghost min-h-11 px-3" onClick={() => { setPic(null); setDrop({ ...drop, foto: true }); }}>Tirar foto</button>}
        </div>
        <input type="hidden" name="foto" value={pic?.path ?? ''} /><input type="hidden" name="tirar_foto" value={drop.foto ? '1' : ''} />
      </div>
      {busy && <p className="text-sm text-stone-600" role="status">Enviando a imagem…</p>}
      {upErr && <p className="text-sm text-red-800" role="alert">{upErr}</p>}
      <div>
        <label htmlFor="ce-sobre" className="label">Sobre o grupo</label>
        <textarea id="ce-sobre" name="sobre" rows={3} maxLength={400} className="input" defaultValue={about} />
      </div>
      <div>
        <label htmlFor="ce-regras" className="label">Regras do grupo</label>
        <textarea id="ce-regras" name="regras" rows={5} maxLength={1000} className="input" defaultValue={rules}
          placeholder={'Ex.:\n1. Respeito sempre.\n2. Nada de propaganda fora do dia de divulgação.\n3. Combine pagamentos direto com a pessoa, nunca pelo grupo.'} />
        <p className="hint">Aparecem para quem quer entrar, antes de pedir.</p>
      </div>
      {canClose && (
        <fieldset>
          <legend className="label">Quem pode participar</legend>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="tipo" value="aberto" defaultChecked={open} className="h-5 w-5" /> Aberto: qualquer pessoa entra e vê as publicações</label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="tipo" value="fechado" defaultChecked={!open} className="h-5 w-5" /> Fechado: a moderação aprova quem entra, e só quem participa vê</label>
        </fieldset>
      )}
      <button type="submit" className="btn-primary min-h-12 w-full px-4" disabled={pending || busy}>{pending ? 'Salvando…' : 'Salvar grupo'}</button>
    </form>
  );
}
