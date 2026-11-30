'use client';
import { shrinkImage } from '@/lib/shrink-image';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { saveProduct } from '@/app/minha-loja/actions';
import { COMMERCE_CATEGORIES } from '@/lib/commerce-shared';

type Photo = { path?: string; url: string; file?: File };
export interface ProductDefaults {
  id?: string; title: string; price: string; description: string; category: string; condition: 'novo' | 'usado'; available: boolean;
  photos: { path: string; url: string }[];
}

/** Anunciar ou editar produto: até 6 fotos (a primeira é a capa), título, preço ou "a combinar", descrição, categoria, estado. */
export function ProductForm({ defaults }: { defaults: ProductDefaults }) {
  const router = useRouter();
  const [photos, setPhotos] = useState<Photo[]>(defaults.photos);
  const [f, setF] = useState({ title: defaults.title, price: defaults.price, description: defaults.description, category: defaults.category, condition: defaults.condition, available: defaults.available });
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState<string | null>(null);

  function add(e: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    const room = 6 - photos.length;
    if (files.length > room) setErr('Até 6 fotos por produto.');
    setPhotos([...photos, ...files.slice(0, Math.max(room, 0)).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= photos.length) return;
    const next = [...photos]; [next[i], next[j]] = [next[j], next[i]]; setPhotos(next);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!photos.length) { setErr('Adicione pelo menos uma foto do produto.'); return; }
    const working = [...photos];
    try {
      for (const [i, ph] of working.entries()) {
        if (ph.path) continue;
        setStep(`Enviando foto ${i + 1} de ${working.length}…`);
        const fd = new FormData();
        fd.append('file', await shrinkImage(ph.file!)); fd.append('kind', 'product');
        const res = await fetch('/api/upload', { method: 'POST', body: fd });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.path) throw new Error(out.error ?? 'Não deu para enviar a foto.');
        working[i] = { ...ph, path: out.path };
        setPhotos([...working]);
      }
      setStep('Salvando…');
      const r = await saveProduct({ id: defaults.id, ...f, photos: working.map((p) => p.path!) });
      if (r.error) { setErr(r.error); setStep(null); return; }
      router.push(`/minha-loja/produto/${r.id}?ok=${defaults.id ? 'salvo' : 'novo'}`);
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Não deu para salvar.');
      setStep(null);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-4 p-5" data-testid="product-form">
      {err && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="product-error">{err}</p>}
      <div>
        <span className="label">Fotos ({photos.length} de 6, a primeira é a capa)</span>
        <ul className="mt-1 grid grid-cols-3 gap-2 sm:grid-cols-6">
          {photos.map((p, i) => (
            <li key={p.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`Foto ${i + 1}`} className="aspect-square w-full rounded-xl object-cover" />
              <div className="mt-1 flex justify-between text-xs">
                <button type="button" className="btn-ghost min-h-9 px-1" onClick={() => move(i, -1)} aria-label={`Mover foto ${i + 1} para antes`} disabled={i === 0}>‹</button>
                <button type="button" className="btn-ghost min-h-9 px-1" onClick={() => setPhotos(photos.filter((_, k) => k !== i))} aria-label={`Tirar foto ${i + 1}`}>Tirar</button>
                <button type="button" className="btn-ghost min-h-9 px-1" onClick={() => move(i, 1)} aria-label={`Mover foto ${i + 1} para depois`} disabled={i === photos.length - 1}>›</button>
              </div>
            </li>
          ))}
        </ul>
        {photos.length < 6 && (
          <label className="btn-outline mt-2 min-h-11 cursor-pointer px-4">
            Adicionar fotos
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={add} className="sr-only" data-testid="product-photos" />
          </label>
        )}
      </div>
      <div>
        <label htmlFor="p-title" className="label">Título</label>
        <input id="p-title" className="input" maxLength={80} required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="p-price" className="label">Preço em reais</label>
          <input id="p-price" className="input" inputMode="decimal" placeholder="Vazio = a combinar" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        </div>
        <div>
          <label htmlFor="p-cat" className="label">Categoria</label>
          <select id="p-cat" className="input" required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            <option value="">Escolha</option>
            {COMMERCE_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>
      </div>
      <fieldset>
        <legend className="label">Estado</legend>
        <div className="flex gap-4">
          {(['novo', 'usado'] as const).map((c) => (
            <label key={c} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="estado" checked={f.condition === c} onChange={() => setF({ ...f, condition: c })} className="h-5 w-5" /> {c === 'novo' ? 'Novo' : 'Usado'}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="p-desc" className="label">Descrição</label>
        <textarea id="p-desc" rows={4} className="input" maxLength={1000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </div>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={f.available} onChange={(e) => setF({ ...f, available: e.target.checked })} className="h-5 w-5" /> Disponível agora
      </label>
      <p className="text-sm text-stone-600">Não é permitido anunciar remédio controlado, arma, bebida para menores, animal silvestre ou produto pirata, nem pedir pagamento adiantado.</p>
      <button type="submit" className="btn-primary min-h-12 w-full px-4" disabled={!!step}>{step ?? (defaults.id ? 'Salvar anúncio' : 'Publicar anúncio')}</button>
    </form>
  );
}
