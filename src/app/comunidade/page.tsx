import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** V5: o feed da comunidade agora é a Início. Links antigos (com filtros e página) continuam funcionando. */
export default async function Comunidade({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, one);
  const s = q.toString();
  redirect(s ? `/?${s}` : '/');
}
