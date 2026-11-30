import { NextResponse } from 'next/server';
import { getPilotCity, getUser } from '@/lib/data';
import { getFeed } from '@/lib/posts';
import { FEED_PAGE, nextCursor, readFilters } from '@/lib/posts-shared';

export const dynamic = 'force-dynamic';

/**
 * Próxima página do feed da Início, com os direitos de quem está vendo (a RLS decide o que aparece).
 * cursor = "o<posição>" no Para você (até 200) ou "<data>_<id>" da última publicação em Seguindo e Recentes.
 */
export async function GET(req: Request) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: 'Entre na sua conta.' }, { status: 401 });
  const url = new URL(req.url);
  const sp = Object.fromEntries(url.searchParams.entries());
  const f = readFilters(sp);
  const raw = sp.cursor ?? '';
  const city = await getPilotCity();
  const base = { mode: f.mode, citySlug: city.slug, kind: f.kind, category: f.category, neighborhood: f.neighborhood, limit: FEED_PAGE + 1 };
  let offset = 0;
  let page;
  if (f.mode === 'para_voce') {
    const m = /^o(\d{1,3})$/.exec(raw);
    if (!m) return NextResponse.json({ error: 'Cursor inválido.' }, { status: 400 });
    offset = Math.min(200, Number(m[1]));
    page = await getFeed({ ...base, offset });
  } else {
    const m = /^(.+)_([0-9a-f-]{36})$/.exec(raw);
    if (!m || Number.isNaN(Date.parse(m[1]))) return NextResponse.json({ error: 'Cursor inválido.' }, { status: 400 });
    page = await getFeed({ ...base, before: m[1], beforeId: m[2] });
  }
  const posts = page.slice(0, FEED_PAGE);
  const more = page.length > FEED_PAGE && (f.mode !== 'para_voce' || offset + posts.length < 200);
  return NextResponse.json({ posts, cursor: more ? nextCursor(f.mode, posts, offset) : null }, { headers: { 'cache-control': 'no-store' } });
}
