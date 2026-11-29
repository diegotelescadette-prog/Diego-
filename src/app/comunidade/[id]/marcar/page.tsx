import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';
import { CopyLink } from './CopyLink';
import { getUser } from '@/lib/data';
import { getPosts } from '@/lib/posts';
import { siteUrl } from '@/lib/site';
import { createClient } from '@/lib/supabase/server';
import { tagClient, untagClient } from './actions';

export const metadata: Metadata = { title: 'Marcar o cliente', robots: { index: false } };
export const dynamic = 'force-dynamic';

const OK: Record<string, string> = {
  marcado: 'Cliente marcado. Avisamos no app para ele confirmar e avaliar.',
  link: 'Link criado. Mande para o seu cliente pelo WhatsApp.',
  desfeito: 'Marcação desfeita.',
};
const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Campo_Grande' }) : '');

/** O prestador marca o cliente do trabalho: um cliente de pedido concluído no app, ou um link de convite. */
export default async function Marcar({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await getUser();
  const post = z.string().uuid().safeParse(id).success ? (await getPosts({ post: id, limit: 1 }))[0] : undefined;
  if (!user || !post || post.author.id !== user.id || post.kind !== 'trabalho') {
    return (
      <div className="mx-auto max-w-xl post p-6 text-center" data-testid="tag-unavailable">
        <h1 className="text-2xl">Não dá para marcar cliente aqui</h1>
        <p className="mt-2 text-stone-700">Só quem publicou um trabalho pode marcar o cliente dele.</p>
        <Link href={`/comunidade/${id}`} className="btn-primary mt-4">Voltar à publicação</Link>
      </div>
    );
  }
  const supabase = await createClient();
  const [{ data: tag }, { data: clients }] = await Promise.all([
    supabase.from('post_client_tags').select('status, token, booking_id, client_id').eq('post_id', id).maybeSingle(),
    supabase.rpc('taggable_clients'),
  ]);
  const list = (clients ?? []) as { booking_id: string; client_name: string; service_name: string; completed_at: string | null }[];
  const link = tag?.status === 'pendente' ? `${await siteUrl()}/avaliar/${tag.token}` : null;
  const text = link ? `Oi! Postei no Próximo o serviço que fiz para você. Você pode confirmar e me avaliar por este link: ${link}` : '';

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <header>
        <h1 className="text-2xl text-stone-900">Marcar o cliente</h1>
        <p className="text-stone-700">O cliente confirma que o serviço foi para ele e deixa a avaliação. Ela aparece na publicação e no seu perfil.</p>
      </header>
      {sp.ok && OK[sp.ok] && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="tag-msg">{OK[sp.ok]}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="tag-msg">{sp.erro}</p>}

      {tag?.status === 'confirmado' && <p className="post p-4" data-testid="tag-status">O cliente já confirmou e avaliou este trabalho.</p>}

      {tag?.status === 'pendente' && (
        <section className="post space-y-3 p-4" data-testid="tag-status" aria-labelledby="pend-t">
          <h2 id="pend-t" className="text-lg">Aguardando o cliente</h2>
          <p className="text-stone-700">{tag.client_id ? 'O cliente já recebeu o aviso. Se quiser, mande também o link.' : 'Mande este link para o seu cliente. Ele entra (ou cria a conta), confirma e avalia.'}</p>
          <CopyLink link={link!} text={text} />
          <form action={untagClient}>
            <input type="hidden" name="post" value={id} />
            <button type="submit" className="btn-ghost min-h-11 px-3 text-sm">Desfazer marcação</button>
          </form>
        </section>
      )}

      {tag?.status !== 'confirmado' && (
        <>
          {list.length > 0 && (
            <section aria-labelledby="app-t" className="space-y-2" data-testid="taggable">
              <h2 id="app-t" className="text-lg">Clientes dos seus pedidos no app</h2>
              <ul className="space-y-2">
                {list.map((c) => (
                  <li key={c.booking_id} className="post flex items-center justify-between gap-3 p-3">
                    <span><span className="block font-semibold">{c.client_name}</span><span className="text-sm text-stone-600">{c.service_name} · {fmt(c.completed_at)}</span></span>
                    <form action={tagClient}>
                      <input type="hidden" name="post" value={id} />
                      <input type="hidden" name="booking" value={c.booking_id} />
                      <button type="submit" className="btn-outline min-h-11 px-3" aria-label={`Marcar ${c.client_name}`}>Marcar</button>
                    </form>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!(tag?.status === 'pendente' && !tag.client_id) && (
            <section aria-labelledby="link-t" className="post space-y-2 p-4">
              <h2 id="link-t" className="text-lg">Cliente de fora do app?</h2>
              <p className="text-stone-700">Crie um link para mandar pelo WhatsApp. Só quem abrir o link pode confirmar e avaliar.</p>
              <form action={tagClient}>
                <input type="hidden" name="post" value={id} />
                <button type="submit" className="btn-primary min-h-11 px-4" data-testid="make-link">Criar link de convite</button>
              </form>
            </section>
          )}
        </>
      )}
      <Link href={`/comunidade/${id}`} className="inline-block font-semibold text-brand-700 underline">Voltar à publicação</Link>
    </div>
  );
}
