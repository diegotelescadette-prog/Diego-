import { verseDay, verseFor } from '@/lib/verses';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { Analytics } from '@vercel/analytics/next';
import { cookies } from 'next/headers';
import { setTheme } from '@/app/tema/actions';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/inter';
import './globals.css';
import { AppShell } from '@/components/AppShell';
import { AutoTheme } from '@/components/AutoTheme';
import { getIsAdmin, getUser, photoUrl } from '@/lib/data';
import { recordActivity } from '@/lib/performance';
import { createClient } from '@/lib/supabase/server';
import { APP_NAME, PILOT_TAGLINE } from '@/config/brand';

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://appproximo.com.br').replace(/\/$/, '');
/** Prévia do link (WhatsApp, Facebook, Google): logo, frase e imagem fixa em public/og-image.jpg. */
const SHARE_IMAGE = { url: '/og-image.jpg', width: 1200, height: 630, alt: `${APP_NAME}: gente de confiança, perto de você` };

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: PILOT_TAGLINE,
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: 'default' },
  openGraph: { type: 'website', locale: 'pt_BR', siteName: APP_NAME, title: APP_NAME, description: PILOT_TAGLINE, url: '/', images: [SHARE_IMAGE] },
  twitter: { card: 'summary_large_image', title: APP_NAME, description: PILOT_TAGLINE, images: [SHARE_IMAGE.url] },
};
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1,
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#faf7f2' }, { media: '(prefers-color-scheme: dark)', color: '#17150f' }],
};

/** Guarda o convite de instalação do navegador (chega antes do app carregar) para o botão "Instalar". */
const INSTALL = `window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__bip=e;window.dispatchEvent(new Event('bip-ready'))})`;

/** No modo Automático, aplica o tema do aparelho antes de pintar (sem piscar) e acompanha a troca. */
const AUTO_THEME = `(function(){try{var m=window.matchMedia('(prefers-color-scheme: dark)');var s=function(){document.documentElement.dataset.theme=m.matches?'dark':'light'};s();m.addEventListener('change',s)}catch(e){}})()`;

async function unreadCount(userId: string | undefined) {
  if (!userId) return 0;
  const supabase = await createClient();
  // Lembretes de encontros (24 h e 1 h antes) entram como avisos quando a pessoa abre o app.
  await supabase.rpc('due_reminders');
  // Versículo do dia: um aviso no sino por dia (a partir das 5h), para quem não desligou.
  const day = verseDay();
  await supabase.rpc('daily_verse_notice', { p_day: day, p_ref: verseFor(day).ref });
  // Prestador que subiu de nível ganha um aviso (Ativo, Destaque, Referência).
  await supabase.rpc('check_my_level');
  const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('read_at', null);
  return count ?? 0;
}

async function unreadMessages(userId: string | undefined) {
  if (!userId) return 0;
  const { data } = await (await createClient()).rpc('unread_messages');
  return Number(data ?? 0);
}

/** Perfil de prestador (se tem), nome público e foto de quem está usando, para o topo. */
async function whoAmI(userId: string | undefined) {
  if (!userId) return { hasProfile: false, name: null, photo: null };
  const supabase = await createClient();
  const [{ data: prof }, { data: nm }] = await Promise.all([
    supabase.from('provider_profiles').select('id, display_name, photo_path, status').eq('id', userId).maybeSingle(),
    supabase.from('member_names').select('name, photo_path').eq('user_id', userId).maybeSingle(),
  ]);
  return { hasProfile: !!prof, name: (nm?.name ?? prof?.display_name ?? '').trim() || null, photo: photoUrl((prof?.status === 'published' && prof.photo_path) || nm?.photo_path || prof?.photo_path) };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser();
  const [isAdmin, me, unread, unreadMsgs, jar] = await Promise.all([getIsAdmin(), whoAmI(user?.id), unreadCount(user?.id), unreadMessages(user?.id), cookies(), user ? recordActivity() : null]);
  const tema = jar.get('tema')?.value === 'escuro' ? 'escuro' : jar.get('tema')?.value === 'claro' ? 'claro' : 'auto';
  const footer = (
    <footer className="border-t border-line bg-paper">
      <div className="mx-auto flex max-w-7xl flex-wrap gap-x-6 gap-y-2 px-4 py-6 text-sm text-stone-600">
        <span>© {new Date().getFullYear()} {APP_NAME} · Piloto em Campo Grande–MS</span>
        <Link href="/privacidade" className="underline">Privacidade</Link>
        <Link href="/termos" className="underline">Termos de uso</Link>
        <form action={setTheme} className="flex flex-wrap items-center gap-x-3" aria-label="Aparência" data-testid="theme-picker">
          <span>Aparência:</span>
          {([['auto', 'Automático'], ['claro', 'Claro'], ['escuro', 'Escuro']] as const).map(([v, label]) => (
            <button key={v} type="submit" name="tema" value={v} className="theme-opt min-h-11 underline" aria-pressed={tema === v}>{label}</button>
          ))}
        </form>
      </div>
    </footer>
  );
  return (
    <html lang="pt-BR" data-theme={tema === 'escuro' ? 'dark' : tema === 'claro' ? 'light' : undefined} suppressHydrationWarning>
      <head>
        {tema === 'auto' && <script dangerouslySetInnerHTML={{ __html: AUTO_THEME }} />}
        <script dangerouslySetInnerHTML={{ __html: INSTALL }} />
      </head>
      <body className="flex min-h-dvh flex-col">
        {tema === 'auto' && <AutoTheme />}
        <AppShell viewer={{ loggedIn: !!user, hasProfile: me.hasProfile, isAdmin, email: user?.email ?? null, unread, unreadMsgs, name: me.name, photo: me.photo }} footer={footer}>
          {children}
        </AppShell>
        <Analytics />
      </body>
    </html>
  );
}
