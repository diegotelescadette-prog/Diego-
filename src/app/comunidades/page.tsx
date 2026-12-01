import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { joinSuggested } from './actions';
import { getUser } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { Avatar } from '@/components/Avatar';
import { getCommunities, getRecommendedCommunities, KIND_COMMUNITY, type CommunityRow } from '@/lib/social';

export const metadata: Metadata = { title: 'Comunidades' };
export const dynamic = 'force-dynamic';

function Row({ c }: { c: CommunityRow }) {
  return (
    <li>
      <Link href={`/comunidades/${c.slug}`} className="card block p-4 hover:border-brand-300" data-testid="community-card">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-stone-900">{c.name}</span>
          <span className="soft-tag mod-comunidade text-xs">{KIND_COMMUNITY[c.kind]}{c.open ? '' : ' fechado'}</span>
        </span>
        {c.about && <span className="mt-1 block text-sm text-stone-700">{c.about}</span>}
        <span className="mt-1 block text-sm text-stone-600">
          {c.members === 1 ? '1 participante' : `${c.members} participantes`}
          {c.posts_week > 0 ? ` · ${c.posts_week} ${c.posts_week === 1 ? 'publicação' : 'publicações'} esta semana` : ''}
          {c.my_status === 'ativo' ? ' · você participa' : c.my_status === 'pendente' ? ' · pedido enviado' : ''}
        </span>
      </Link>
    </li>
  );
}

/** Comunidades: as que participo, as sugeridas (meu bairro e minha profissão) e grupos para descobrir. */
export default async function Comunidades({ searchParams }: { searchParams: Promise<{ q?: string; erro?: string }> }) {
  const user = await getUser();
  if (!user) redirect('/entrar?next=/comunidades');
  const sp = await searchParams;
  const sb = await createClient();
  const [all, { data: acc }, { data: prof }, recommended] = await Promise.all([
    getCommunities(sp.q), 
    sb.from('member_accounts').select('neighborhood_id, neighborhoods(name)').eq('user_id', user.id).maybeSingle(),
    sb.from('provider_profiles').select('provider_services(services(category_id, service_categories(name)))').eq('id', user.id).maybeSingle(),
    sp.q ? Promise.resolve([]) : getRecommendedCommunities(),
  ]);
  const mine = all.filter((c) => c.my_status);
  const others = all.filter((c) => !c.my_status);
  const hood = acc as unknown as { neighborhood_id: number; neighborhoods: { name: string } | null } | null;
  const cats = new Map<number, string>();
  for (const ps of ((prof as unknown as { provider_services: { services: { category_id: number; service_categories: { name: string } } }[] } | null)?.provider_services ?? [])) {
    cats.set(ps.services.category_id, ps.services.service_categories.name);
  }
  const { data: existing } = await sb.from('communities').select('id, neighborhood_id, category_id');
  const mineIds = new Set(mine.map((c) => c.id));
  const hoodComm = (existing ?? []).find((c) => c.neighborhood_id === hood?.neighborhood_id);
  const joined = (catId: number) => (existing ?? []).some((e) => e.category_id === catId && mineIds.has(e.id));
  const suggestions = [
    ...(hood?.neighborhoods && !(hoodComm && mineIds.has(hoodComm.id))
      ? [{ tipo: 'bairro', ref: hood.neighborhood_id, label: `Vizinhos do ${hood.neighborhoods.name}`, hint: hoodComm ? 'A comunidade do seu bairro' : 'Seja a primeira pessoa do seu bairro' }] : []),
    ...[...cats].filter(([id]) => !joined(id)).slice(0, 2)
      .map(([id, name]) => ({ tipo: 'profissao', ref: id, label: `${name} em Campo Grande`, hint: 'Quem trabalha com o mesmo que você' })),
  ];
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl text-stone-900">Comunidades</h1>
        <Link href="/comunidades/nova" className="btn-primary min-h-11 px-4" data-testid="new-community">Criar grupo</Link>
      </div>
      <p className="text-stone-700">Grupos do seu bairro, da sua profissão e de interesses em comum. O que se publica num grupo aparece só nele.</p>
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">{sp.erro}</p>}
      {suggestions.length > 0 && (
        <section aria-labelledby="sg-t" className="space-y-2">
          <h2 id="sg-t" className="text-xl">Sugeridas para você</h2>
          <ul className="space-y-2">
            {suggestions.map((s) => (
              <li key={`${s.tipo}-${s.ref}`} className="card flex flex-wrap items-center justify-between gap-3 p-4" data-testid="community-suggestion">
                <span><span className="block font-bold">{s.label}</span><span className="text-sm text-stone-600">{s.hint}</span></span>
                <form action={joinSuggested}>
                  <input type="hidden" name="tipo" value={s.tipo} /><input type="hidden" name="ref" value={s.ref} />
                  <button className="btn-outline min-h-11 px-4">Participar</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
      {recommended.length > 0 && (
        <section aria-labelledby="rc-t" className="space-y-2" data-testid="community-recommended">
          <h2 id="rc-t" className="text-xl">Recomendadas para você</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {recommended.map((c) => (
              <li key={c.id}>
                <Link href={`/comunidades/${c.slug}`} className="card flex h-full items-start gap-3 p-4 hover:border-brand-300" data-testid="community-rec">
                  <Avatar src={c.photo} name={c.name} size={48} />
                  <span className="min-w-0">
                    <span className="block font-bold text-stone-900">{c.name}</span>
                    <span className="block text-sm text-stone-600">{KIND_COMMUNITY[c.kind]}{c.open ? '' : ' fechado'} · {c.members === 1 ? '1 participante' : `${c.members} participantes`}</span>
                    <span className="block text-sm font-semibold text-brand-800" data-testid="community-rec-reason">{c.reason}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {mine.length > 0 && (
        <section aria-labelledby="mi-t" className="space-y-2">
          <h2 id="mi-t" className="text-xl">Que você participa</h2>
          <ul className="space-y-2">{mine.map((c) => <Row key={c.id} c={c} />)}</ul>
        </section>
      )}
      <form className="flex gap-2" role="search">
        <label htmlFor="cq" className="sr-only">Buscar grupo</label>
        <input id="cq" name="q" defaultValue={sp.q ?? ''} maxLength={60} className="input flex-1" placeholder="Buscar grupo pelo nome" />
        <button className="btn-outline min-h-11 px-4">Buscar</button>
      </form>
      {others.length > 0 ? (
        <section aria-labelledby="ot-t" className="space-y-2">
          <h2 id="ot-t" className="text-xl">Para descobrir</h2>
          <ul className="space-y-2">{others.map((c) => <Row key={c.id} c={c} />)}</ul>
        </section>
      ) : sp.q ? <p className="card p-4">Nenhum grupo com esse nome. Que tal criar?</p> : null}
    </div>
  );
}
