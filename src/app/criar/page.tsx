import Link from 'next/link';
import type { Metadata } from 'next';
import { Glyph } from '@/components/CategoryIcon';
import { getUser } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { NAV_ICONS } from '@/lib/nav';
import { createOptions, type CreateOption } from '@/lib/create-options';

export const metadata: Metadata = { title: 'Criar' };
export const dynamic = 'force-dynamic';

function Options({ list, user, testid }: { list: CreateOption[]; user: boolean; testid: string }) {
  return (
    <ul className="card divide-y divide-line p-2" data-testid={testid}>
      {list.map((o) => (
        <li key={o.key}>
          <Link href={user ? o.href : `/entrar?next=${encodeURIComponent(o.href)}`} className="hub-link" data-testid={`criar-${o.key}`}>
            <span className={`ic ic-md ${o.mod}`}><Glyph d={NAV_ICONS[o.icon]} size={20} /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold text-stone-900">{o.title}</span><span className="text-sm text-stone-600">{o.text}</span></span>
            <span aria-hidden="true" className="text-stone-400">›</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** O (+) Criar: tudo o que dá para publicar, num lugar só (as mesmas opções do "O que você quer compartilhar hoje?"). */
export default async function Criar() {
  const user = await getUser();
  let isProvider = false;
  if (user) {
    const { data } = await (await createClient()).from('provider_profiles').select('id').eq('id', user.id).maybeSingle();
    isProvider = !!data;
  }
  const all = createOptions({ isProvider });
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-3xl text-stone-900">O que você quer compartilhar hoje?</h1>
      <h2 className="text-lg font-bold text-stone-800">No feed</h2>
      <Options list={all.filter((o) => o.group === 'feed')} user={!!user} testid="criar-opcoes" />
      <h2 className="text-lg font-bold text-stone-800">Mais</h2>
      <Options list={all.filter((o) => o.group === 'mais')} user={!!user} testid="criar-mais" />
    </div>
  );
}
