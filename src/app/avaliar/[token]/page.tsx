import type { Metadata } from 'next';
import Link from 'next/link';
import { PostCard } from '@/components/PostCard';
import { getUser } from '@/lib/data';
import { getPosts } from '@/lib/posts';
import { createClient } from '@/lib/supabase/server';
import { generalMessage } from '@/lib/whatsapp';
import { answerTag } from './actions';

export const metadata: Metadata = { title: 'Avaliar o serviço', robots: { index: false } };
export const dynamic = 'force-dynamic';

const NOTAS = [
  { n: 5, label: 'Excelente' }, { n: 4, label: 'Muito bom' }, { n: 3, label: 'Bom' }, { n: 2, label: 'Regular' }, { n: 1, label: 'Ruim' },
];

/** Convite de avaliação: o cliente marcado num trabalho confirma que foi ele e avalia, ou diz que não foi ele. */
export default async function Avaliar({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ ok?: string; erro?: string; comentario?: string }> }) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const user = await getUser();
  const supabase = await createClient();
  const { data, error } = /^[0-9a-f]{32}$/.test(token) ? await supabase.rpc('open_client_tag', { p_token: token }) : { data: null, error: { message: 'not_found' } };
  if (error || !data || !user) {
    const own = error?.message.includes('own_post');
    return (
      <div className="mx-auto max-w-xl post p-6 text-center" data-testid="review-unavailable">
        <h1 className="text-2xl">{own ? 'Este convite é para o seu cliente' : 'Convite indisponível'}</h1>
        <p className="mt-2 text-stone-700">{own ? 'Mande o link para quem recebeu o serviço. Só essa pessoa pode avaliar.' : 'O link não existe mais, foi desfeito por quem publicou ou já foi usado por outra pessoa.'}</p>
        <Link href="/comunidade" className="btn-primary mt-4">Ir para a comunidade</Link>
      </div>
    );
  }
  const tag = data as { post_id: string; status: 'pendente' | 'confirmado' | 'recusado'; rating: number | null; comment: string | null; provider_name: string };
  const post = (await getPosts({ post: tag.post_id, limit: 1 }))[0];

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <header>
        <h1 className="text-2xl text-stone-900">{tag.provider_name} marcou você num trabalho</h1>
        <p className="text-stone-700">Confirme se o serviço foi para você e conte como foi. Sua avaliação aparece na publicação, com o seu nome público.</p>
      </header>
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="review-msg">{sp.erro}</p>}
      {post && <PostCard post={post} viewerId={user.id} message={generalMessage(post.service ?? 'um serviço', null, false)} />}

      {tag.status === 'pendente' ? (
        <section className="post space-y-4 p-4" aria-labelledby="av-t">
          <h2 id="av-t" className="text-lg">Sua avaliação</h2>
          <form action={answerTag} className="space-y-4" data-testid="review-form">
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="resposta" value="sim" />
            <fieldset>
              <legend className="mb-2 font-semibold">Nota</legend>
              <div className="flex flex-wrap gap-2">
                {NOTAS.map((x) => (
                  <label key={x.n} className="qchip min-h-11 cursor-pointer has-[:checked]:border-brand-500 has-[:checked]:font-bold">
                    <input type="radio" name="nota" value={x.n} required className="sr-only" />
                    {x.n} de 5: {x.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="comentario" className="label">Comentário (opcional)</label>
              <textarea id="comentario" name="comentario" rows={3} maxLength={500} defaultValue={sp.comentario ?? ''} className="input" />
            </div>
            <button type="submit" className="btn-primary min-h-12 w-full px-4">Confirmar e avaliar</button>
          </form>
          <form action={answerTag}>
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="resposta" value="nao" />
            <button type="submit" className="btn-ghost min-h-11 w-full px-3">Não fui eu, recusar marcação</button>
          </form>
        </section>
      ) : (
        <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="review-done">
          {tag.status === 'confirmado' ? `Obrigado! Você avaliou com ${tag.rating} de 5.` : 'Marcação recusada. Seu nome não aparece na publicação.'}
        </p>
      )}
    </div>
  );
}
