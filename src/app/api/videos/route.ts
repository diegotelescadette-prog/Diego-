import { NextResponse } from 'next/server';
import { getPilotCity, getUser } from '@/lib/data';
import { getFeed } from '@/lib/posts';
import { decodeCursor, encodeCursor, VIDEOS_PAGE } from '@/lib/posts-shared';

export const dynamic = 'force-dynamic';

/** Próximos vídeos da área Vídeos (mais novos primeiro), com os direitos de quem vê. cursor = "<data>_<id>". */
export async function GET(req: Request) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: 'Entre na sua conta.' }, { status: 401 });
  const c = decodeCursor(new URL(req.url).searchParams.get('cursor') ?? '');
  if (!c) return NextResponse.json({ error: 'Cursor inválido.' }, { status: 400 });
  const city = await getPilotCity();
  const page = await getFeed({ mode: 'recentes', citySlug: city.slug, media: 'video', limit: VIDEOS_PAGE + 1, ...c });
  const posts = page.slice(0, VIDEOS_PAGE);
  return NextResponse.json({ posts, cursor: page.length > VIDEOS_PAGE ? encodeCursor(posts[posts.length - 1]) : null }, { headers: { 'cache-control': 'no-store' } });
}
