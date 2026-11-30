import type { Metadata } from 'next';
import Link from 'next/link';
import { Restricted } from '@/components/Restricted';
import { SubmitButton } from '@/components/SubmitButton';
import { createClient } from '@/lib/supabase/server';
import { ownerAccountAction } from './actions';

export const metadata: Metadata = { title: 'Contas' };
export const dynamic = 'force-dynamic';

type Row = {
  user_id: string; email: string | null; full_name: string | null; public_name: string | null; created_at: string; last_sign_in_at: string | null;
  confirmed: boolean; banned_until: string | null; ban_reason: string | null; is_provider: boolean; is_admin: boolean; is_owner: boolean; total: number;
};
const FILTERS = [['', 'Todas'], ['novas_7', 'Novas (7 dias)'], ['sem_acesso_30', 'Sem acesso há 30 dias'], ['banidas', 'Banidas']] as const;
const fmt = (d: string | null) => d ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Campo_Grande', dateStyle: 'short', timeStyle: 'short' }).format(new Date(d)) : 'Nunca';
const forever = (d: string) => new Date(d).getFullYear() - new Date().getFullYear() > 50;

/** Contas do app: só o dono abre. Nome, e-mail, cadastro e último acesso; banir com motivo, tudo no histórico. */
export default async function Contas({ searchParams }: { searchParams: Promise<{ q?: string; f?: string; pagina?: string; msg?: string }> }) {
  const supabase = await createClient();
  const { data: owner } = await supabase.rpc('is_owner');
  if (!owner) return <Restricted what="Os dados das contas" />;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.pagina) || 1);
  const filter = FILTERS.some(([k]) => k === sp.f) ? sp.f! : '';
  const { data } = await supabase.rpc('owner_accounts', { p_query: sp.q ?? null, p_page: page, p_filter: filter || null });
  const rows = (data ?? []) as Row[];
  const total = Number(rows[0]?.total ?? 0);
  const href = (f: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: sp.q, f: filter, ...f })) if (v) q.set(k, String(v));
    const s = q.toString();
    return `/admin/contas${s ? `?${s}` : ''}`;
  };
  const here = href({ pagina: page > 1 ? page : undefined });
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-extrabold">Contas</h1>
        <p className="flex flex-wrap gap-3 text-sm font-semibold">
          <a href={`/admin/contas/planilha${href({}).replace('/admin/contas', '')}`} className="text-brand-700 hover:underline" data-testid="contas-planilha" download>Baixar planilha</a>
          <Link href="/admin?aba=historico" className="text-brand-700 hover:underline">Ver histórico</Link>
        </p>
      </div>
      <p className="text-sm text-stone-600">Só a sua conta abre esta área. Telefone e documentos não aparecem aqui. A planilha segue a busca e o filtro escolhidos, e cada download fica no histórico.</p>
      {sp.msg && <p role="status" className="rounded-xl bg-brand-50 p-3 text-brand-900" data-testid="contas-msg">{sp.msg}</p>}
      <form method="get" action="/admin/contas" role="search" className="flex flex-wrap gap-2">
        <label htmlFor="cq" className="sr-only">Buscar por nome ou e-mail</label>
        <input id="cq" name="q" defaultValue={sp.q ?? ''} className="input min-w-0 flex-1" placeholder="Buscar por nome ou e-mail" />
        {filter && <input type="hidden" name="f" value={filter} />}
        <button className="btn-primary min-h-11 px-4" type="submit">Buscar</button>
      </form>
      <nav aria-label="Filtro" className="flex flex-wrap gap-2">
        {FILTERS.map(([k, l]) => (
          <Link key={k} href={href({ f: k || undefined })} aria-current={filter === k ? 'page' : undefined}
            className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${filter === k ? 'bg-brand-700 text-white' : 'bg-surface text-stone-700 ring-1 ring-line'}`}>{l}</Link>
        ))}
      </nav>
      <p className="text-sm text-stone-700" data-testid="contas-total">{total === 1 ? '1 conta' : `${total} contas`}</p>
      {rows.length === 0 ? (
        <p className="card p-5 text-stone-700">Nenhuma conta encontrada com esse filtro.</p>
      ) : (
        <ul className="space-y-2" data-testid="contas-list">
          {rows.map((r) => (
            <li key={r.user_id} className="card space-y-2 p-4" data-testid="conta">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-stone-900">{r.full_name ?? r.public_name ?? 'Sem cadastro completo'}</p>
                  <p className="break-all text-sm text-stone-700" data-testid="conta-email">{r.email}</p>
                </div>
                <p className="flex flex-wrap gap-1 text-xs font-semibold">
                  {r.is_owner && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-brand-900">Dono</span>}
                  {r.is_admin && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-brand-900">Admin</span>}
                  {r.is_provider && <span className="rounded-full bg-sage px-2 py-0.5 text-stone-900">Prestador</span>}
                  {!r.confirmed && <span className="rounded-full bg-hoje-100 px-2 py-0.5 text-stone-900">E-mail não confirmado</span>}
                  {r.banned_until && <span className="rounded-full bg-red-100 px-2 py-0.5 text-red-900" data-testid="conta-banida">Banida</span>}
                </p>
              </div>
              <p className="text-sm text-stone-600">Cadastro: {fmt(r.created_at)} · Último acesso: <span data-testid="conta-acesso">{fmt(r.last_sign_in_at)}</span></p>
              {r.banned_until ? (
                <div className="rounded-xl bg-red-50 p-3 text-sm text-red-900">
                  <p>Banida {forever(r.banned_until) ? 'sem prazo' : `até ${fmt(r.banned_until)}`}{r.ban_reason ? `. Motivo: ${r.ban_reason}` : '.'}</p>
                  <form action={ownerAccountAction} className="mt-2">
                    <input type="hidden" name="user" value={r.user_id} />
                    <input type="hidden" name="back" value={here} />
                    <SubmitButton className="btn-outline min-h-11 px-4" name="op" value="desbanir">Desfazer banimento</SubmitButton>
                  </form>
                </div>
              ) : !r.is_owner && (
                <details>
                  <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-red-800">Banir conta</summary>
                  <form action={ownerAccountAction} className="mt-2 space-y-2" data-testid="ban-form">
                    <input type="hidden" name="user" value={r.user_id} />
                    <input type="hidden" name="back" value={here} />
                    <div>
                      <label className="label" htmlFor={`br-${r.user_id}`}>Motivo do banimento</label>
                      <textarea id={`br-${r.user_id}`} name="reason" className="input" rows={2} minLength={5} maxLength={500} required />
                    </div>
                    <div>
                      <label className="label" htmlFor={`bd-${r.user_id}`}>Prazo</label>
                      <select id={`bd-${r.user_id}`} name="days" className="input" defaultValue="0">
                        <option value="7">7 dias</option>
                        <option value="30">30 dias</option>
                        <option value="0">Sem prazo</option>
                      </select>
                    </div>
                    <p className="text-sm text-stone-600">A pessoa sai do app na hora e não consegue entrar até o fim do prazo.</p>
                    <SubmitButton className="btn-danger min-h-11 px-4" name="op" value="banir">Banir</SubmitButton>
                  </form>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {(page > 1 || total > page * 50) && (
        <nav aria-label="Páginas" className="flex justify-between gap-2">
          {page > 1 ? <Link className="btn-outline min-h-11 px-4" href={href({ pagina: page - 1 > 1 ? page - 1 : undefined })}>Anteriores</Link> : <span />}
          {total > page * 50 && <Link className="btn-outline min-h-11 px-4" href={href({ pagina: page + 1 })}>Próximas</Link>}
        </nav>
      )}
    </div>
  );
}
