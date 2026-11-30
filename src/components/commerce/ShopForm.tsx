'use client';
import { shrinkImage } from '@/lib/shrink-image';

import { useActionState, useState } from 'react';
import { saveShop, type ShopState } from '@/app/minha-loja/actions';
import { COMMERCE_CATEGORIES } from '@/lib/commerce-shared';

export interface ShopDefaults {
  nome: string; categoria: string; bairro: string; horario: string; sobre: string; entrega: boolean; retirada: boolean; logo: string | null;
}

/** Cadastro e edição da loja. A logo sobe antes (reprocessada no servidor) e o caminho vai junto com o formulário. */
export function ShopForm({ defaults, bairros, editing }: { defaults: ShopDefaults; bairros: { id: number; name: string }[]; editing: boolean }) {
  const [state, action, pending] = useActionState<ShopState, FormData>(saveShop, null);
  const v = { ...defaults, ...(state?.values ?? {}) } as ShopDefaults & Record<string, string>;
  const [logo, setLogo] = useState<{ path: string; preview: string } | null>(null);
  const [upErr, setUpErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUpErr(null); setBusy(true);
    const fd = new FormData();
    fd.append('file', await shrinkImage(file)); fd.append('kind', 'product');
    const res = await fetch('/api/upload', { method: 'POST', body: fd }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !out.path) { setUpErr(out.error ?? 'Não deu para enviar a logo.'); return; }
    setLogo({ path: out.path, preview: URL.createObjectURL(file) });
  }

  return (
    <form action={action} className="card space-y-4 p-5" data-testid="shop-form">
      {state?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="shop-error">{state.error}</p>}
      <div>
        <label htmlFor="s-nome" className="label">Nome da loja</label>
        <input id="s-nome" name="nome" className="input" maxLength={60} required defaultValue={v.nome} key={`n-${v.nome}`} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="s-cat" className="label">Categoria</label>
          <select id="s-cat" name="categoria" className="input" required defaultValue={v.categoria} key={`c-${v.categoria}`}>
            <option value="">Escolha</option>
            {COMMERCE_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="s-bairro" className="label">Bairro</label>
          <select id="s-bairro" name="bairro" className="input" defaultValue={v.bairro} key={`b-${v.bairro}`}>
            <option value="">Sem endereço fixo</option>
            {bairros.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      </div>
      <fieldset>
        <legend className="label">Como a pessoa recebe</legend>
        <div className="flex flex-wrap gap-4">
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="entrega" value="1" defaultChecked={defaults.entrega} className="h-5 w-5" /> Faço entrega</label>
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="retirada" value="1" defaultChecked={defaults.retirada} className="h-5 w-5" /> Retirada no local</label>
        </div>
      </fieldset>
      <div>
        <label htmlFor="s-hor" className="label">Horário (opcional)</label>
        <input id="s-hor" name="horario" className="input" maxLength={120} placeholder="Ex.: seg a sáb, 8h às 18h" defaultValue={v.horario} />
      </div>
      <div>
        <label htmlFor="s-sobre" className="label">Sobre a loja (opcional)</label>
        <textarea id="s-sobre" name="sobre" rows={3} className="input" maxLength={400} defaultValue={v.sobre} />
      </div>
      <div>
        <label htmlFor="s-logo" className="label">Foto ou logo (opcional)</label>
        <div className="flex items-center gap-3">
          {(logo?.preview ?? defaults.logo) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo?.preview ?? defaults.logo!} alt="" className="h-16 w-16 rounded-2xl object-cover" />
          )}
          <input id="s-logo" type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} className="text-sm" />
        </div>
        {busy && <p className="mt-1 text-sm text-stone-600" role="status">Enviando a foto…</p>}
        {upErr && <p className="mt-1 text-sm text-red-800" role="alert">{upErr}</p>}
        <input type="hidden" name="logo" value={logo?.path ?? ''} />
      </div>
      <button type="submit" className="btn-primary min-h-12 w-full px-4" disabled={pending || busy}>
        {pending ? 'Salvando…' : editing ? 'Salvar loja' : 'Criar minha loja'}
      </button>
    </form>
  );
}
