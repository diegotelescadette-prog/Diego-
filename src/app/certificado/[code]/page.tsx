import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { durationLabel, EVENT_KIND_LABEL, normalizeTicket, ticketLabel, type EventKind } from '@/lib/events-shared';

export const metadata: Metadata = { title: 'Validar certificado', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/** Validação pública do certificado (sem conta): confirma nome público, evento e data. */
export default async function Certificado({ params }: { params: Promise<{ code: string }> }) {
  const code = normalizeTicket((await params).code).slice(0, 8);
  const { data } = code.length === 8 ? await (await createClient()).rpc('verify_certificate', { p_code: code }) : { data: null };
  const c = data as { name: string; title: string; kind: EventKind; organizer: string; starts_at: string; ends_at: string } | null;
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-3xl text-stone-900">Validar certificado</h1>
      {c ? (
        <div className="card space-y-2 p-5" data-testid="certificate-valid">
          <p className="verified w-fit">Certificado válido</p>
          <p className="text-stone-900"><strong>{c.name}</strong> participou {c.kind === 'curso' || c.kind === 'encontro' ? 'do' : 'da'} {EVENT_KIND_LABEL[c.kind].toLowerCase()} “{c.title}”, organizado por {c.organizer}.</p>
          <p className="text-stone-700">Em {new Date(c.starts_at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Campo_Grande' })}, {durationLabel(c.starts_at, c.ends_at)}.</p>
          <p className="text-sm text-stone-600">Código {ticketLabel(code)}</p>
        </div>
      ) : (
        <p className="card p-5 text-stone-700" data-testid="certificate-invalid">Não encontramos um certificado com este código. Confira as letras e números.</p>
      )}
    </div>
  );
}
