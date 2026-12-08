import Link from 'next/link';
import type { Metadata } from 'next';
import { DeleteAccount } from './DeleteAccount';
import { PushToggle } from './PushToggle';
import { APP_NAME } from '@/config/brand';
import { InstallApp } from '@/components/InstallApp';
import { setHoodDigestPref, setVersePref, undoFeedHide } from './actions';
import { SubmitButton } from '@/components/SubmitButton';
import { getUser } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { STATUS_LABEL, type ProviderStatus } from '@/lib/types';

export const metadata: Metadata = { title: 'Minha conta' };
export const dynamic = 'force-dynamic';

export default async function Conta({ searchParams }: { searchParams: Promise<{ senha?: string; avisos?: string; feed?: string }> }) {
  const sp = await searchParams;
  const user = (await getUser())!;
  const supabase = await createClient();
  const [{ data: p }, { data: pref }, { data: mutes }, { count: hiddenPosts }] = await Promise.all([
    supabase.from('provider_profiles').select('status').eq('id', user.id).maybeSingle(),
    supabase.from('notification_prefs').select('verse, hood_digest').eq('user_id', user.id).maybeSingle(),
    supabase.rpc('my_feed_mutes'),
    supabase.from('feed_hides').select('id', { count: 'exact', head: true }).eq('user_id', user.id).not('post_id', 'is', null),
  ]);
  const muted = (mutes ?? []) as { id: number; author_id: string; name: string; until: string }[];
  const verseOn = pref?.verse !== false;
  const hoodOn = pref?.hood_digest !== false;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-3xl text-stone-900">Perfil</h1>
      {sp.senha && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900">Senha alterada.</p>}
      <section className="card p-5">
        <p><span className="font-semibold">E-mail de acesso:</span> {user.email}</p>
        <p className="hint">Visível só para você.</p>
        <Link href="/recuperar-senha" className="mt-2 inline-block text-brand-700 underline">Trocar senha</Link>
      </section>
      <nav aria-label="Meu espaço" className="card p-2" data-testid="perfil-links">
        <ul className="divide-y divide-line">
          {[
            ['/agenda', 'Minha agenda'], ['/pedidos', 'Meus pedidos'], ['/curriculo', 'Meu currículo'],
            ['/minhas-candidaturas', 'Minhas candidaturas'], ['/minhas-vagas', 'Vagas que publiquei'], ['/favoritos', 'Salvos'],
            ['/minhas-publicacoes', 'Minhas publicações na comunidade'], ['/desempenho', 'Seu desempenho'], ['/comunidade', 'Comunidade'], ['/tour', 'Conhecer o app (tour)'],
          ].map(([href, label]) => (
            <li key={href}><Link href={href} className="flex min-h-12 items-center justify-between rounded-xl px-3 font-semibold text-stone-800 hover:bg-paper">{label}<span aria-hidden="true" className="text-stone-400">›</span></Link></li>
          ))}
        </ul>
      </nav>
      <section id="avisos" className="card space-y-3 p-5" data-testid="avisos">
        <h2 className="text-lg font-bold">Versículo do dia e notificações</h2>
        {sp.avisos && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900">Preferência salva.</p>}
        <form action={setVersePref} className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-stone-700">Versículo do dia às 5h: <strong data-testid="verse-pref">{verseOn ? 'ligado' : 'desligado'}</strong></p>
          <input type="hidden" name="on" value={verseOn ? '0' : '1'} />
          <SubmitButton className="btn-outline min-h-11 px-4">{verseOn ? 'Desligar' : 'Ligar'}</SubmitButton>
        </form>
        <form action={setHoodDigestPref} className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-stone-700">Novidades do seu bairro, uma vez por semana: <strong data-testid="hood-pref">{hoodOn ? 'ligado' : 'desligado'}</strong></p>
          <input type="hidden" name="on" value={hoodOn ? '0' : '1'} />
          <SubmitButton className="btn-outline min-h-11 px-4">{hoodOn ? 'Desligar' : 'Ligar'}</SubmitButton>
        </form>
        <PushToggle />
      </section>
      <InstallApp />
      <section className="card p-5">
        <h2 className="text-lg font-bold">Perfil profissional</h2>
        {p ? (
          <p className="mt-1">Estado: <strong>{STATUS_LABEL[p.status as ProviderStatus]}</strong>. <Link className="text-brand-700 underline" href="/painel">Abrir painel</Link></p>
        ) : (
          <>
            <p className="mt-1 text-stone-700">Use esta mesma conta para oferecer seus serviços.</p>
            <Link href="/painel/perfil" className="btn-primary mt-3">Ativar perfil profissional</Link>
          </>
        )}
      </section>
      <section id="feed" className="card space-y-3 p-5" aria-labelledby="feed-t" data-testid="conta-feed">
        <h2 id="feed-t" className="text-lg font-bold">O que você ocultou do feed</h2>
        {sp.feed && <p role="status" className="rounded-xl bg-sage p-3 text-stone-900">Pronto, o feed foi atualizado.</p>}
        {muted.length === 0 && !hiddenPosts ? (
          <p className="text-stone-700">Nada ocultado. No menu ⋯ de cada publicação você pode escolher "Não quero ver isso" ou "Mostrar menos" de alguém.</p>
        ) : (
          <ul className="divide-y divide-line">
            {muted.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="conta-feed-mute">
                <span>Menos de <strong>{m.name}</strong> até {new Date(m.until).toLocaleDateString('pt-BR', { timeZone: 'America/Campo_Grande' })}</span>
                <form action={undoFeedHide}><input type="hidden" name="id" value={m.id} /><SubmitButton className="btn-ghost min-h-11 px-3">Desfazer</SubmitButton></form>
              </li>
            ))}
            {!!hiddenPosts && (
              <li className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="conta-feed-posts">
                <span>{hiddenPosts === 1 ? '1 publicação ocultada' : `${hiddenPosts} publicações ocultadas`}</span>
                <form action={undoFeedHide}><input type="hidden" name="op" value="publicacoes" /><SubmitButton className="btn-ghost min-h-11 px-3">Mostrar de novo</SubmitButton></form>
              </li>
            )}
          </ul>
        )}
      </section>
      <section className="card space-y-2 p-5" aria-labelledby="meus-dados-t">
        <h2 id="meus-dados-t" className="text-lg font-bold">Meus dados</h2>
        <p className="text-stone-700">Baixe um arquivo com tudo o que o {APP_NAME} guarda sobre a sua conta: cadastro, perfil, publicações, mensagens que você enviou, pedidos, candidaturas e preferências. É um direito seu pela LGPD.</p>
        <a href="/conta/meus-dados" className="btn-outline min-h-11 px-4" download data-testid="meus-dados">Baixar meus dados</a>
      </section>
      <section className="card border-red-200 p-5">
        <h2 className="text-lg font-bold text-red-800">Excluir conta e dados</h2>
        <DeleteAccount />
      </section>
    </div>
  );
}
