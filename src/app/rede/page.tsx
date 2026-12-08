import type { Metadata } from 'next';
import { Suggestions } from '@/components/social/Suggestions';
import { getSuggestions } from '@/lib/discover';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Avatar } from '@/components/Avatar';
import { Glyph } from '@/components/CategoryIcon';
import { NAV_ICONS } from '@/lib/nav';
import { getUser, photoUrl } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { getCommunities, getConnections, getInbox, KIND_COMMUNITY } from '@/lib/social';
import { getMyFollowers, getMyFollowing } from '@/lib/people';
import { FollowCounts, PeopleSearch } from '@/components/social/PeopleSearch';

export const metadata: Metadata = { title: 'Rede' };
export const dynamic = 'force-dynamic';

type Followed = { provider_id: string; provider_profiles: { slug: string; display_name: string; photo_path: string | null; status: string } | null };

/** Profissionais que a pessoa segue (só perfis publicados). */
async function getFollowing(userId: string) {
  const { data } = await (await createClient()).from('provider_follows')
    .select('provider_id, provider_profiles(slug, display_name, photo_path, status)')
    .eq('follower_id', userId).order('created_at', { ascending: false }).limit(50);
  return ((data ?? []) as unknown as Followed[])
    .flatMap((r) => (r.provider_profiles && r.provider_profiles.status === 'published'
      ? [{ id: r.provider_id, slug: r.provider_profiles.slug, name: r.provider_profiles.display_name, photo: photoUrl(r.provider_profiles.photo_path) }]
      : []));
}

function SectionHead({ id, title, href, more, testid }: { id: string; title: string; href: string; more: string; testid?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h2 id={id} className="text-xl text-stone-900">{title}</h2>
      <Link href={href} className="text-sm font-semibold text-brand-700 underline-offset-2 hover:underline" data-testid={testid}>{more}</Link>
    </div>
  );
}

/**
 * Rede (V5): as suas pessoas num lugar só. Pedidos de conexão, conexões, quem você segue, suas comunidades e as conversas.
 * Só reúne o que já existe (conexões, seguir, comunidades e mensagens continuam nas páginas de sempre).
 * Conexão (pedido e aceite) e seguir (sem aceite, só prestadores por enquanto) aparecem separados.
 */
export default async function Rede({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect('/entrar?next=/rede');
  const [conns, following, communities, inbox, suggestions, followers, followingAll] = await Promise.all([
    getConnections(), getFollowing(user.id), getCommunities(), getInbox(), getSuggestions(6), getMyFollowers(), getMyFollowing(),
  ]);
  const incoming = conns.filter((r) => r.status === 'pendente' && r.incoming);
  const friends = conns.filter((r) => r.status === 'aceita');
  const mine = communities.filter((c) => c.my_status === 'ativo');
  const chats = inbox.filter((c) => !c.blocked).slice(0, 3);
  const unread = inbox.reduce((n, c) => n + c.unread, 0);

  return (
    <div className="mx-auto max-w-2xl space-y-7">
      <header className="space-y-1">
        <h1 className="text-3xl text-stone-900">Sua rede</h1>
        <p className="text-stone-600">Quem você conhece, quem você acompanha e os grupos de que participa.</p>
      </header>
      <PeopleSearch />
      <FollowCounts followers={followers.length} following={followingAll.length} />

      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="rede-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="rede-msg">{sp.erro}</p>}
      {incoming.length > 0 && (
        <Link href="/conexoes" className="card flex min-h-16 items-center gap-3 border-brand-300 p-4" data-testid="rede-pedidos">
          <span className="ic ic-md mod-servicos" aria-hidden="true"><Glyph d={NAV_ICONS.users} size={20} /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold text-stone-900">
              {incoming.length === 1 ? '1 pedido de conexão' : `${incoming.length} pedidos de conexão`}
            </span>
            <span className="block text-sm text-stone-600">{incoming.slice(0, 3).map((r) => r.name).join(', ')}{incoming.length > 3 ? ' e outras pessoas' : ''}</span>
          </span>
          <span aria-hidden="true" className="text-stone-400">›</span>
        </Link>
      )}

      {suggestions.length > 0 && (
        <section id="sugestoes" aria-labelledby="sug-t" className="space-y-2" data-testid="rede-sugestoes">
          <h2 id="sug-t" className="text-xl text-stone-900">Pessoas que você talvez conheça</h2>
          <Suggestions people={suggestions} />
        </section>
      )}

      <section aria-labelledby="con-t" className="space-y-2" data-testid="rede-conexoes">
        <SectionHead id="con-t" title={friends.length ? `Conexões (${friends.length})` : 'Conexões'} href="/conexoes" more="Ver todas" />
        {friends.length > 0 ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {friends.slice(0, 6).map((r) => (
              <li key={r.user_id}>
                <Link href={`/pessoa/${r.user_id}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="rede-conexao">
                  <Avatar src={null} name={r.name} size={44} round />
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{r.name}</span>
                    {r.neighborhood && <span className="block text-sm text-stone-600">{r.neighborhood}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="card p-4 text-stone-700" data-testid="rede-sem-conexoes">
            Conecte-se com vizinhos e profissionais que você conhece: toque no nome de alguém numa publicação e em <strong>Conectar</strong>.
            O telefone continua protegido.
          </p>
        )}
      </section>

      {following.length > 0 && (
        <section aria-labelledby="seg-t" className="space-y-2" data-testid="rede-seguindo">
          <SectionHead id="seg-t" title={`Quem você segue (${following.length})`} href="/?seguindo=1" more="Ver as publicações" />
          <ul className="stories" aria-label="Profissionais que você segue">
            {following.map((p) => (
              <li key={p.id}>
                <Link href={`/p/${p.slug}`} className="story" data-testid="rede-seguido">
                  <span className="story-ring seen"><Avatar src={p.photo} name={p.name} size={60} round /></span>
                  <span className="story-name">{p.name.split(' ')[0]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="gru-t" className="space-y-2" data-testid="rede-comunidades">
        <SectionHead id="gru-t" title="Suas comunidades" href="/comunidades" more={mine.length ? 'Ver todas' : 'Encontrar comunidades'} testid="rede-ver-comunidades" />
        {mine.length > 0 ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {mine.slice(0, 6).map((c) => (
              <li key={c.id}>
                <Link href={`/comunidades/${c.slug}`} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid="rede-comunidade">
                  <span className="ic ic-md mod-comunidade" aria-hidden="true"><Glyph d={NAV_ICONS.pin} size={20} /></span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-stone-900">{c.name}</span>
                    <span className="block text-sm text-stone-600">{KIND_COMMUNITY[c.kind]}{c.posts_week ? ` · ${c.posts_week} ${c.posts_week === 1 ? 'publicação' : 'publicações'} na semana` : ''}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="card p-4 text-stone-700">Participe da comunidade do seu bairro, da sua profissão ou de um grupo de interesse.</p>
        )}
      </section>

      <section aria-labelledby="msg-t" className="space-y-2" data-testid="rede-mensagens">
        <SectionHead id="msg-t" title={unread ? `Mensagens (${unread} ${unread === 1 ? 'nova' : 'novas'})` : 'Mensagens'} href="/mensagens" more="Abrir mensagens" />
        {chats.length > 0 ? (
          <ul className="card divide-y divide-line">
            {chats.map((c) => (
              <li key={c.conversation_id}>
                <Link href={`/mensagens/${c.conversation_id}`} className="flex min-h-16 items-center gap-3 p-3 hover:bg-stone-50">
                  <Avatar src={null} name={c.other_name} size={40} round />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-stone-900">{c.other_name}</span>
                    <span className="block truncate text-sm text-stone-600">{c.last_mine ? 'Você: ' : ''}{c.last_body}</span>
                  </span>
                  {c.unread > 0 && <span className="rounded-full bg-[#e2a03f] px-2 py-0.5 text-sm font-bold text-[#1c1a17]" aria-label={`${c.unread} novas`}>{c.unread}</span>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="card p-4 text-stone-700">Converse com suas conexões e com profissionais sem mostrar o seu telefone.</p>
        )}
      </section>
    </div>
  );
}
