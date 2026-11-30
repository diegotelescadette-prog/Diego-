import Link from 'next/link';
import type { Metadata } from 'next';
import { DeleteAccount } from './DeleteAccount';
import { PushToggle } from './PushToggle';
import { APP_NAME } from '@/config/brand';
import { InstallApp } from '@/components/InstallApp';
import { setVersePref } from './actions';
import { SubmitButton } from '@/components/SubmitButton';
import { getUser } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { STATUS_LABEL, type ProviderStatus } from '@/lib/types';

export const metadata: Metadata = { title: 'Minha conta' };
export const dynamic = 'force-dynamic';

export default async function Conta({ searchParams }: { searchParams: Promise<{ senha?: string; avisos?: string }> }) {
  const sp = await searchParams;
  const user = (await getUser())!;
  const supabase = await createClient();
  const [{ data: p }, { data: pref }] = await Promise.all([
    supabase.from('provider_profiles').select('status').eq('id', user.id).maybeSingle(),
    supabase.from('notification_prefs').select('verse').eq('user_id', user.id).maybeSingle(),
  ]);
  const verseOn = pref?.verse !== false;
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
            ['/minhas-publicacoes', 'Minhas publicações na comunidade'], ['/comunidade', 'Comunidade'],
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
