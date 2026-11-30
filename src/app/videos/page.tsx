import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Reels } from '@/components/Reels';
import { getPilotCity, getUser } from '@/lib/data';
import { getFeed } from '@/lib/posts';
import { encodeCursor, VIDEOS_PAGE } from '@/lib/posts-shared';

export const metadata: Metadata = { title: 'Vídeos' };
export const dynamic = 'force-dynamic';

/**
 * Vídeos (V5): os vídeos das publicações da comunidade, um por tela, mais novos primeiro.
 * Mesmas regras do feed: quem vê, bloqueio e fora de comunidades. Começam sem som e só tocam quando aparecem.
 */
export default async function Videos() {
  const user = await getUser();
  if (!user) redirect('/entrar?motivo=videos&next=/videos');
  const city = await getPilotCity();
  const page = await getFeed({ mode: 'recentes', citySlug: city.slug, media: 'video', limit: VIDEOS_PAGE + 1 });
  const posts = page.slice(0, VIDEOS_PAGE);
  return (
    <div className="mx-auto max-w-md space-y-3">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-3xl text-stone-900">Vídeos</h1>
        <Link href="/publicar?tipo=dia_a_dia&midia=video" className="btn-outline min-h-11 px-4 text-sm" data-testid="videos-publicar">Publicar vídeo</Link>
      </header>
      {posts.length ? (
        <Reels first={posts} cursor={page.length > VIDEOS_PAGE ? encodeCursor(posts[posts.length - 1]) : null} viewerId={user.id} place={city.name} />
      ) : (
        <div className="post p-5 text-stone-700" data-testid="videos-empty">
          <p className="text-lg font-bold text-stone-900">Ainda não há vídeos por aqui</p>
          <p className="mt-1">Mostre um trabalho, a sua loja ou o seu dia em um vídeo curto.</p>
          <Link href="/publicar?tipo=dia_a_dia&midia=video" className="btn-primary mt-3 min-h-11 px-4">Publicar vídeo</Link>
        </div>
      )}
    </div>
  );
}
