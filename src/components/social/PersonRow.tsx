import Link from 'next/link';
import { Avatar } from '@/components/Avatar';

/** Linha de pessoa (busca e seguidores): foto, nome e uma ou duas linhas de apoio. Leva ao perfil. */
export function PersonRow({ href, name, photo, lines, badge, testid, roundPhoto = true }: {
  href: string; name: string; photo: string | null; lines: (string | null | undefined)[]; badge?: string | null; testid?: string; roundPhoto?: boolean;
}) {
  const sub = lines.filter(Boolean);
  return (
    <Link href={href} className="card flex min-h-16 items-center gap-3 p-3 hover:border-brand-300" data-testid={testid}>
      <Avatar src={photo} name={name} size={48} round={roundPhoto} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-stone-900">{name}</span>
        {badge && <span className="mr-1 inline-block rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700" data-testid="selo-profissional">{badge}</span>}
        {sub.map((l, i) => <span key={i} className="block truncate text-sm text-stone-600">{l}</span>)}
      </span>
      <span aria-hidden="true" className="text-stone-400">›</span>
    </Link>
  );
}
