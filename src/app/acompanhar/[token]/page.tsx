import type { Metadata } from 'next';
import { AutoRefresh } from '@/components/meetings/AutoRefresh';
import { VerifiedBadge } from '@/components/jobs/JobCard';
import { getSharedMeeting } from '@/lib/meetings';
import { hourOf, MEETING_KIND_LABEL, meetingWhen } from '@/lib/meetings-shared';

export const metadata: Metadata = { title: 'Acompanhar encontro', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/** Página de quem acompanha (pessoa de confiança, sem conta): dia, local, com quem, chegada, saída e pedido de ajuda. */
export default async function Acompanhar({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const s = await getSharedMeeting(token);
  if (!s) {
    return (
      <div className="mx-auto max-w-xl space-y-3" data-testid="shared-gone">
        <h1 className="text-3xl text-stone-900">Link indisponível</h1>
        <p className="card p-5 text-stone-700">Este link não está mais ativo. Ele para de funcionar quando a pessoa desliga o compartilhamento ou um dia depois do encontro.</p>
      </div>
    );
  }
  const status = s.status === 'cancelada' ? 'O encontro foi cancelado.' : s.status === 'recusada' ? 'O encontro não vai acontecer.'
    : s.checkout_at ? `${s.person} saiu do encontro às ${hourOf(s.checkout_at)}.`
    : s.checkin_at ? `${s.person} chegou às ${hourOf(s.checkin_at)} e ainda não fez o check-out.`
    : `${s.person} ainda não chegou.`;
  return (
    <div className="mx-auto max-w-xl space-y-4" data-testid="shared-meeting">
      <AutoRefresh />
      <h1 className="text-3xl text-stone-900">{s.person} compartilhou um encontro com você</h1>
      {s.help_at && (
        <p role="alert" className="rounded-xl bg-red-50 p-4 font-bold text-red-900" data-testid="shared-help">
          {s.person} pediu ajuda às {hourOf(s.help_at)}. Tente falar com {s.person} agora. Em caso de perigo, ligue 190.
        </p>
      )}
      <div className="card space-y-3 p-5">
        <p className="soft-tag mod-encontros w-fit text-xs">{MEETING_KIND_LABEL[s.kind]}</p>
        <p className="text-xl font-bold text-stone-900">{s.title}</p>
        <p className="text-stone-800">Quando: {meetingWhen(s.starts_at, s.ends_at)}</p>
        <p className="text-stone-800">Onde: {s.mode === 'video' ? 'Chamada de vídeo' : s.place}</p>
        {s.place_kind === 'comercial' && <VerifiedBadge label="Local verificado" />}
        <p className="flex flex-wrap items-center gap-2 text-stone-800">Com: <strong>{s.other}</strong>{s.other_verified && <VerifiedBadge />}</p>
        <p className="rounded-xl bg-paper p-3 font-semibold text-stone-900" data-testid="shared-status">{status}</p>
      </div>
      <p className="text-sm text-stone-600">Esta página se atualiza sozinha. O Próximo é uma rede de confiança de Campo Grande; quem marcou o encontro usa os recursos de segurança do app.</p>
    </div>
  );
}
