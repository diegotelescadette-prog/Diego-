import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { toCsv } from '@/lib/csv';

export const dynamic = 'force-dynamic';

const FILTERS = ['novas_7', 'sem_acesso_30', 'banidas'];
const MAX_PAGES = 400; // 20 mil contas por planilha
const fmt = (d: string | null) => d ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Campo_Grande', dateStyle: 'short', timeStyle: 'short' }).format(new Date(d)) : '';

type Row = {
  email: string | null; full_name: string | null; public_name: string | null; created_at: string; last_sign_in_at: string | null;
  confirmed: boolean; banned_until: string | null; ban_reason: string | null; is_provider: boolean; is_admin: boolean; total: number;
};

/** Planilha da base de contas: só o dono baixa, com a mesma busca e filtro da tela. Cada download fica no histórico. */
export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: owner } = await supabase.rpc('is_owner');
  if (!owner) return NextResponse.json({ error: 'Acesso restrito' }, { status: 403 });
  const url = new URL(req.url);
  const q = url.searchParams.get('q')?.trim() || null;
  const f = url.searchParams.get('f');
  const filter = f && FILTERS.includes(f) ? f : null;
  const rows: Row[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, error } = await supabase.rpc('owner_accounts', { p_query: q, p_page: page, p_filter: filter });
    if (error) return NextResponse.json({ error: 'Não foi possível gerar a planilha' }, { status: 500 });
    const batch = (data ?? []) as Row[];
    rows.push(...batch);
    if (batch.length < 50 || rows.length >= Number(batch[0]?.total ?? 0)) break;
  }
  const { error: logError } = await supabase.rpc('owner_log_export', { p_rows: rows.length, p_filter: [filter, q].filter(Boolean).join(', ') });
  if (logError) return NextResponse.json({ error: 'Não foi possível registrar a exportação' }, { status: 500 });
  const yn = (b: boolean) => (b ? 'Sim' : 'Não');
  const body = toCsv(
    ['Nome', 'Nome público', 'E-mail', 'Cadastro', 'Último acesso', 'E-mail confirmado', 'Prestador', 'Admin', 'Banida até', 'Motivo do banimento'],
    rows.map((r) => [r.full_name, r.public_name, r.email, fmt(r.created_at), fmt(r.last_sign_in_at), yn(r.confirmed), yn(r.is_provider), yn(r.is_admin), fmt(r.banned_until), r.ban_reason]),
  );
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande' }).format(new Date());
  return new NextResponse(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="contas-${day}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
