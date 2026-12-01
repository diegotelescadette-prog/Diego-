import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { membershipAction, moderateAction } from '../actions';
import { Avatar } from '@/components/Avatar';
import { PostCard } from '@/components/PostCard';
import { getPilotCity, getUser, photoUrl } from '@/lib/data';
import { getPosts } from '@/lib/posts';
import { getCommunity, getCommunityPeople, getCommunityReports, KIND_COMMUNITY } from '@/lib/social';
import { generalMessage } from '@/lib/whatsapp';

export const metadata: Metadata = { title: 'Comunidade' };
export const dynamic = 'force-dynamic';

type Tab = 'publicacoes' | 'sobre' | 'membros' | 'moderacao';
const TAB_LABEL: Record<Tab, string> = { publicacoes: 'Publicações', sobre: 'Sobre e regras', membros: 'Membros', moderacao: 'Moderação' };
const ROLE: Record<string, string> = { admin: 'Administração', moderador: 'Moderação', membro: '' };
const REASON: Record<string, string> = { golpe_ou_cobranca: 'Golpe ou cobrança', conteudo_improprio: 'Conteúdo impróprio', ofensa_ou_assedio: 'Ofensa ou assédio', spam: 'Propaganda', outro: 'Outro' };

/**
 * Página da comunidade (V5, Fase 4): foto, capa, regras, quem participa, publicar só aqui (com enquete),
 * e a moderação do grupo (pedidos, denúncias, moderadores).
 */
export default async function Comunidade({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; erro?: string; aba?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/comunidades/${slug}`)}`);
  const c = await getCommunity(slug);
  if (!c) notFound();
  const tabs: Tab[] = ['publicacoes', 'sobre', ...(c.visible ? ['membros' as const] : []), ...(c.can_moderate ? ['moderacao' as const] : [])];
  const tab: Tab = tabs.includes(sp.aba as Tab) ? sp.aba as Tab : 'publicacoes';
  const [posts, city, people, reports] = await Promise.all([
    c.visible && tab === 'publicacoes' ? getPosts({ community: c.id, limit: 30 }) : Promise.resolve([]),
    getPilotCity(),
    c.visible && tab === 'membros' ? getCommunityPeople(c.id) : Promise.resolve([]),
    c.can_moderate ? getCommunityReports(c.id) : Promise.resolve([]),
  ]);
  const member = c.my_status === 'ativo';
  const hidden = <><input type="hidden" name="comunidade" value={c.id} /><input type="hidden" name="slug" value={c.slug} /></>;
  const cover = photoUrl(c.cover_path);
  const photo = photoUrl(c.photo_path);
  const modCount = (c.pending ?? []).length + reports.length;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/comunidades" className="text-sm font-semibold text-brand-700 underline">Todas as comunidades</Link>
      {sp.ok && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900" data-testid="community-msg">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="community-msg">{sp.erro}</p>}
      <header className="card overflow-hidden" data-testid="community-header">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div className="pf-cover" data-testid="community-cover">{cover && <img src={cover} alt="" />}</div>
        <div className="space-y-3 px-4 pb-5 sm:px-6">
          <div className="pf-avatar" style={{ borderRadius: 20 }}><Avatar src={photo} name={c.name} size={88} /></div>
          <p className="soft-tag mod-comunidade w-fit text-xs">{KIND_COMMUNITY[c.kind]}{c.open ? ' aberto' : ' fechado'}</p>
          <h1 className="text-3xl text-stone-900">{c.name}</h1>
          {c.about && <p className="text-stone-700">{c.about}</p>}
          <p className="text-sm text-stone-600" data-testid="community-members">
            {c.members === 1 ? '1 participante' : `${c.members} participantes`}
            {c.moderators.length > 0 && ` · moderação: ${c.moderators.join(', ')}`}
          </p>
          <div className="flex flex-wrap gap-2">
            {member && <Link href={`/publicar?tipo=dia_a_dia&comunidade=${c.slug}`} className="btn-primary min-h-11 px-4" data-testid="community-post">Publicar aqui</Link>}
            {c.can_admin && <Link href={`/comunidades/${c.slug}/editar`} className="btn-outline min-h-11 px-4" data-testid="community-edit">Editar grupo</Link>}
            <form action={membershipAction}>{hidden}
              {!c.my_status && <button name="op" value="entrar" className="btn-primary min-h-11 px-4" data-testid="community-join">{c.open ? 'Participar' : 'Pedir para participar'}</button>}
              {c.my_status === 'pendente' && <button name="op" value="cancelar" className="btn-outline min-h-11 px-4" data-testid="community-cancel">Pedido enviado · cancelar</button>}
              {member && <button name="op" value="sair" className="btn-ghost min-h-11 px-3" data-testid="community-leave">Sair</button>}
            </form>
          </div>
          {!c.my_status && c.rules && (
            <details className="rounded-xl bg-paper p-3 text-sm" data-testid="community-rules-preview">
              <summary className="cursor-pointer font-semibold text-stone-900">Leia as regras antes de entrar</summary>
              <p className="mt-2 whitespace-pre-line text-stone-800">{c.rules}</p>
            </details>
          )}
        </div>
        <nav aria-label="Seções do grupo" className="pf-tabs" data-testid="community-tabs">
          {tabs.map((t) => (
            <Link key={t} href={`/comunidades/${c.slug}?aba=${t}`} scroll={false} replace aria-current={tab === t ? 'page' : undefined}>
              {TAB_LABEL[t]}{t === 'moderacao' && modCount > 0 ? ` (${modCount})` : ''}
            </Link>
          ))}
        </nav>
      </header>

      {tab === 'sobre' && (
        <section aria-labelledby="cs-t" className="card space-y-3 p-5" data-testid="community-about">
          <h2 id="cs-t" className="text-xl">Sobre</h2>
          <p className="text-stone-800">{c.about ?? 'Sem apresentação ainda.'}</p>
          <h3 className="text-lg">Regras do grupo</h3>
          {c.rules ? <p className="whitespace-pre-line text-stone-800" data-testid="community-rules">{c.rules}</p>
            : <p className="text-stone-600">Este grupo segue as regras gerais do Próximo: respeito, nada de golpe ou cobrança pelo app, nada de ofensa.</p>}
        </section>
      )}

      {tab === 'membros' && (
        <section aria-labelledby="cm-t" className="card p-5" data-testid="community-people">
          <h2 id="cm-t" className="mb-2 text-xl">Quem participa</h2>
          <ul className="divide-y divide-line">
            {people.map((p) => (
              <li key={p.user_id} className="flex flex-wrap items-center gap-3 py-3" data-testid="community-person">
                <Link href={`/pessoa/${p.user_id}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar src={p.photo} name={p.name} size={40} round />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-stone-900">{p.name}</span>
                    {ROLE[p.role] && <span className="block text-sm text-stone-600" data-testid="community-person-role">{ROLE[p.role]}</span>}
                  </span>
                </Link>
                {c.can_admin && p.user_id !== user.id && p.role !== 'admin' && (
                  <form action={moderateAction} className="flex gap-2">{hidden}<input type="hidden" name="pessoa" value={p.user_id} />
                    {p.role === 'membro'
                      ? <button name="op" value="moderador" className="btn-outline min-h-10 px-3 text-sm" data-testid="community-make-mod">Tornar moderador</button>
                      : <button name="op" value="membro" className="btn-ghost min-h-10 px-3 text-sm" data-testid="community-unmake-mod">Tirar da moderação</button>}
                    {p.role === 'membro' && <button name="op" value="remover" className="btn-ghost min-h-10 px-3 text-sm text-red-800">Remover</button>}
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'moderacao' && c.can_moderate && (
        <div className="space-y-5" data-testid="community-moderation">
          <section aria-labelledby="pd-t" className="space-y-2">
            <h2 id="pd-t" className="text-xl">Pedidos para entrar</h2>
            {(c.pending ?? []).length === 0 ? <p className="text-stone-600">Nenhum pedido agora.</p> : (
              <ul className="space-y-2">
                {(c.pending ?? []).map((p) => (
                  <li key={p.user_id} className="card flex flex-wrap items-center justify-between gap-3 p-4" data-testid="community-pending">
                    <Link href={`/pessoa/${p.user_id}`} className="font-bold hover:underline">{p.name}</Link>
                    <form action={moderateAction} className="flex gap-2">{hidden}<input type="hidden" name="pessoa" value={p.user_id} />
                      <button name="op" value="aprovar" className="btn-primary min-h-11 px-4">Aprovar</button>
                      <button name="op" value="recusar" className="btn-ghost min-h-11 px-3">Recusar</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="dn-t" className="space-y-2">
            <h2 id="dn-t" className="text-xl">Denúncias de publicações</h2>
            {reports.length === 0 ? <p className="text-stone-600">Nenhuma denúncia aberta.</p> : (
              <ul className="space-y-2">
                {reports.map((r) => (
                  <li key={r.post_id} className="card space-y-2 p-4" data-testid="community-report">
                    <p className="font-semibold">{r.reports === 1 ? '1 denúncia' : `${r.reports} denúncias`} · {r.reasons.map((x) => REASON[x] ?? x).join(', ')}</p>
                    <p className="text-sm text-stone-600">Publicação de {r.author_name}</p>
                    <blockquote className="rounded-xl bg-stone-50 p-3 text-stone-800">{r.body}</blockquote>
                    <form action={moderateAction} className="flex flex-wrap gap-2">{hidden}<input type="hidden" name="post" value={r.post_id} />
                      <button name="op" value="ocultar" className="btn-danger min-h-11 px-4" data-testid="community-report-hide">Ocultar do grupo</button>
                      <button name="op" value="manter" className="btn-outline min-h-11 px-4" data-testid="community-report-keep">Manter</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-stone-600">Quem denunciou não aparece. Casos graves também vão para a equipe do Próximo.</p>
          </section>
        </div>
      )}

      {tab === 'publicacoes' && (!c.visible ? (
        <p className="card p-5" data-testid="community-closed">Este grupo é fechado. As publicações aparecem para quem participa.</p>
      ) : posts.length === 0 ? (
        <p className="card p-5" data-testid="community-empty">{member ? 'Ainda não há publicações aqui. Que tal começar?' : 'Ainda não há publicações aqui. Participe para publicar.'}</p>
      ) : (
        <section aria-label="Publicações da comunidade" className="space-y-3" data-testid="community-feed">
          {posts.map((p) => (
            <div key={p.id} className="space-y-1">
              <PostCard post={p} viewerId={user.id} message={generalMessage(p.service ?? 'um serviço', city.name, false)} />
              {c.can_moderate && p.author.id !== user.id && (
                <form action={moderateAction} className="px-1">{hidden}<input type="hidden" name="post" value={p.id} />
                  <button className="btn-ghost min-h-9 px-2 text-sm text-red-800" data-testid="community-hide-post">Ocultar do grupo</button>
                </form>
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
