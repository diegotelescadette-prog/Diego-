'use client';
import { shrinkImage } from '@/lib/shrink-image';

import { useActionState, useState } from 'react';
import { saveShop, type ShopState } from '@/app/minha-loja/actions';
import { COMMERCE_CATEGORIES } from '@/lib/commerce-shared';

export interface ShopDefaults {
  nome: string; categoria: string; bairro: string; horario: string; sobre: string; entrega: boolean; retirada: boolean; logo: string | null;
  sobre_longo: string; endereco: string; instagram: string; whatsapp: boolean; capa: string | null;
}

/** Cadastro e edição da loja. A logo sobe antes (reprocessada no servidor) e o caminho vai junto com o formulário. */
export function ShopForm({ defaults, bairros, editing }: { defaults: ShopDefaults; bairros: { id: number; name: string }[]; editing: boolean }) {
  const [state, action, pending] = useActionState<ShopState, FormData>(saveShop, null);
  const v = { ...defaults, ...(state?.values ?? {}) } as ShopDefaults & Record<string, string>;
  const [logo, setLogo] = useState<{ path: string; preview: string } | null>(null);
  const [upErr, setUpErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cover, setCover] = useState<{ path: string; preview: string } | null>(null);
  const [dropCover, setDropCover] = useState(false);

  async function upload(file: File, kind: 'product' | 'shopcover'): Promise<string | null> {
    setUpErr(null); setBusy(true);
    const fd = new FormData();
    fd.append('file', await shrinkImage(file)); fd.append('kind', kind);
    const res = await fetch('/api/upload', { method: 'POST', body: fd }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !out.path) { setUpErr(out.error ?? (kind === 'product' ? 'Não deu para enviar a logo.' : 'Não deu para enviar a capa.')); return null; }
    return out.path as string;
  }
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const path = await upload(file, 'product');
    if (path) setLogo({ path, preview: URL.createObjectURL(file) });
  }
  async function pickCover(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const path = await upload(file, 'shopcover');
    if (path) { setCover({ path, preview: URL.createObjectURL(file) }); setDropCover(false); }
  }
  const coverShown = dropCover ? null : cover?.preview ?? defaults.capa;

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
      <div>
        <label htmlFor="s-capa" className="label">Capa da página (opcional)</label>
        {coverShown && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={coverShown} alt="" className="mb-2 aspect-[3/1] w-full rounded-2xl object-cover" data-testid="shop-cover-preview" />
        )}
        <div className="flex flex-wrap items-center gap-3">
          <input id="s-capa" type="file" accept="image/jpeg,image/png,image/webp" onChange={pickCover} className="text-sm" data-testid="shop-cover-input" />
          {coverShown && <button type="button" className="btn-ghost min-h-11 px-3" onClick={() => { setCover(null); setDropCover(true); }}>Tirar capa</button>}
        </div>
        <p className="mt-1 text-sm text-stone-600">Uma faixa larga no topo da página, como uma vitrine.</p>
        <input type="hidden" name="capa" value={cover?.path ?? ''} />
        <input type="hidden" name="tirar_capa" value={dropCover ? '1' : ''} />
      </div>
      <div>
        <label htmlFor="s-sobre-longo" className="label">Apresentação completa (opcional)</label>
        <textarea id="s-sobre-longo" name="sobre_longo" rows={5} className="input" maxLength={1500} defaultValue={v.sobre_longo}
          placeholder="Conte a história do negócio, o que faz, diferenciais, formas de atendimento." />
      </div>
      <div>
        <label htmlFor="s-end" className="label">Endereço comercial (opcional)</label>
        <input id="s-end" name="endereco" className="input" maxLength={160} defaultValue={v.endereco} placeholder="Só se tiver ponto aberto ao público" />
        <p className="mt-1 text-sm text-stone-600">Não coloque o endereço da sua casa.</p>
      </div>
      <div>
        <label htmlFor="s-ig" className="label">Instagram da loja (opcional)</label>
        <input id="s-ig" name="instagram" className="input" maxLength={60} autoCapitalize="none" autoCorrect="off" spellCheck={false} defaultValue={v.instagram} placeholder="@sualoja" data-testid="shop-instagram" />
        <p className="mt-1 text-sm text-stone-600">Aparece um botão para o Instagram na página da loja.</p>
      </div>
      <label className="flex min-h-11 items-start gap-2">
        <input type="checkbox" name="whatsapp" value="1" defaultChecked={defaults.whatsapp} className="mt-1 h-5 w-5" data-testid="shop-whatsapp-open" />
        <span>Mostrar botão de WhatsApp na página. <span className="text-sm text-stone-600">O número não aparece na tela: só abre o WhatsApp de quem toca, com conta no Ágape.</span></span>
      </label>
      <button type="submit" className="btn-primary min-h-12 w-full px-4" disabled={pending || busy}>
        {pending ? 'Salvando…' : editing ? 'Salvar loja' : 'Criar minha loja'}
      </button>
    </form>
  );
}
