'use client';
import { useMemo, useState } from 'react';
import { PersonRow } from './PersonRow';

export interface FollowItem { key: string; href: string; name: string; photo: string | null; lines: (string | null)[]; badge?: string | null; round?: boolean }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Lista de seguidores ou de quem você segue, com um campo que filtra pelo nome enquanto você digita. */
export function FollowList({ items, label, empty, testid }: { items: FollowItem[]; label: string; empty: React.ReactNode; testid: string }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const t = norm(q.trim());
    return t ? items.filter((i) => ` ${norm(i.name)}`.includes(` ${t}`)) : items;
  }, [items, q]);
  if (!items.length) return <div className="card p-5 text-stone-700" data-testid={`${testid}-vazio`}>{empty}</div>;
  return (
    <div className="space-y-3">
      <div role="search">
        <label htmlFor={`${testid}-q`} className="sr-only">{label}</label>
        <input id={`${testid}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)} className="input" placeholder={label}
          autoComplete="off" enterKeyHint="search" data-testid={`${testid}-busca`} />
      </div>
      {shown.length ? (
        <ul className="grid gap-2 sm:grid-cols-2" data-testid={testid}>
          {shown.map((i) => (
            <li key={i.key} className="min-w-0"><PersonRow href={i.href} name={i.name} photo={i.photo} lines={i.lines} badge={i.badge} roundPhoto={i.round !== false} testid={`${testid}-item`} /></li>
          ))}
        </ul>
      ) : (
        <p className="card p-4 text-stone-700" data-testid={`${testid}-nada`}>Ninguém com “{q.trim()}” nesta lista.</p>
      )}
    </div>
  );
}
