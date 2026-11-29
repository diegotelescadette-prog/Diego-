import Link from 'next/link';
import { connectionAction, startConversation } from '@/app/pessoa/actions';
import type { ConnState } from '@/lib/social';

/** Conectar · Mensagem · Bloquear, conforme a situação entre quem vê e a pessoa. */
export function ConnectButtons({ id, name, state, canMessage, back }: { id: string; name: string; state: ConnState; canMessage: boolean; back?: string }) {
  if (state === 'eu') return null;
  const hidden = <><input type="hidden" name="pessoa" value={id} />{back && <input type="hidden" name="voltar" value={back} />}</>;
  return (
    <div className="space-y-2" data-testid="connect-buttons">
      <div className="flex flex-wrap gap-2">
        {state === 'nenhuma' && (
          <form action={connectionAction}>{hidden}<button name="op" value="conectar" className="btn-primary min-h-11 px-4" data-testid="btn-conectar">Conectar</button></form>
        )}
        {state === 'enviada' && (
          <form action={connectionAction}>{hidden}<button name="op" value="desfazer" className="btn-outline min-h-11 px-4" data-testid="btn-cancelar">Pedido enviado · cancelar</button></form>
        )}
        {state === 'recebida' && (
          <form action={connectionAction} className="flex gap-2">{hidden}
            <button name="op" value="aceitar" className="btn-primary min-h-11 px-4" data-testid="btn-aceitar">Aceitar conexão</button>
            <button name="op" value="recusar" className="btn-ghost min-h-11 px-3">Recusar</button>
          </form>
        )}
        {state === 'conectados' && <span className="soft-tag mod-comunidade self-center" data-testid="conectados">Vocês estão conectados</span>}
        {state !== 'bloqueado' && canMessage && (
          <form action={startConversation}>{hidden}<button className="btn-outline min-h-11 px-4" data-testid="btn-mensagem">Mensagem</button></form>
        )}
        {state !== 'bloqueado' && canMessage && (
          <Link href={`/encontros/novo?com=${id}`} className="btn-outline min-h-11 px-4" data-testid="btn-encontro">Marcar encontro</Link>
        )}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-stone-600">Mais opções</summary>
        <form action={connectionAction} className="mt-2 flex flex-wrap gap-2">{hidden}
          {state === 'conectados' && <button name="op" value="desfazer" className="btn-ghost min-h-10 px-3 text-sm">Desfazer conexão</button>}
          {state === 'bloqueado'
            ? <button name="op" value="desbloquear" className="btn-outline min-h-10 px-3 text-sm">Desbloquear</button>
            : <button name="op" value="bloquear" className="btn-ghost min-h-10 px-3 text-sm text-red-800" aria-label={`Bloquear ${name}`} data-testid="btn-bloquear">Bloquear</button>}
        </form>
      </details>
    </div>
  );
}
