'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { pollMessages, reportMessage, sendMessage } from '@/app/mensagens/actions';
import type { MessageRow } from '@/lib/social';

const REASONS = [
  { key: 'golpe', label: 'Golpe ou pedido de dinheiro' }, { key: 'ofensa', label: 'Ofensa' },
  { key: 'assedio', label: 'Assédio' }, { key: 'spam', label: 'Propaganda repetida' }, { key: 'outro', label: 'Outro' },
];
const hour = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Campo_Grande' });

/** Conversa: mostra as mensagens, busca as novas a cada poucos segundos e envia. */
export function Chat({ conversation, initial, otherName, blocked }: { conversation: string; initial: MessageRow[]; otherName: string; blocked: boolean }) {
  const [msgs, setMsgs] = useState(initial);
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [reporting, setReporting] = useState<number | null>(null);
  const [reported, setReported] = useState<number[]>([]);
  const [pending, start] = useTransition();
  const last = useRef(initial.at(-1)?.id ?? 0);
  const end = useRef<HTMLDivElement>(null);
  const router = useRouter();
  // A conversa foi marcada como lida ao abrir: atualiza o contador do topo.
  useEffect(() => { router.refresh(); }, [router]);

  const merge = (rows: MessageRow[] | undefined) => {
    if (!rows?.length) return;
    setMsgs((old) => {
      const seen = new Set(old.map((m) => m.id));
      const add = rows.filter((r) => !seen.has(r.id));
      return add.length ? [...old, ...add] : old;
    });
    last.current = Math.max(last.current, ...rows.map((r) => r.id));
  };

  useEffect(() => {
    if (blocked) return;
    const t = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const r = await pollMessages(conversation, last.current);
      merge(r.messages);
    }, 4000);
    return () => clearInterval(t);
  }, [conversation, blocked]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs.length]);

  function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setErr(null);
    start(async () => {
      const r = await sendMessage(conversation, body, last.current);
      if (r.error) { setErr(r.error); return; }
      setText('');
      merge(r.messages);
    });
  }

  return (
    <div className="space-y-3">
      <p className="safety p-3 text-sm">Nunca mande Pix, dinheiro adiantado ou dados do cartão para quem você não conhece. A conversa fica registrada no Próximo.</p>
      <ol className="space-y-2" aria-label={`Conversa com ${otherName}`} data-testid="messages">
        {msgs.length === 0 && <li className="text-center text-sm text-stone-600">Comece a conversa com uma mensagem.</li>}
        {msgs.map((m) => (
          <li key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`} data-testid="message">
            <div className={`max-w-[85%] rounded-2xl px-3 py-2 ${m.mine ? 'bg-brand-100 text-stone-900' : 'bg-surface text-stone-900 ring-1 ring-line'}`}>
              {m.removed
                ? <p className="text-sm italic text-stone-600">Mensagem removida pela equipe.</p>
                : <p className="whitespace-pre-wrap break-words">{m.body}</p>}
              <p className="mt-1 text-xs text-stone-600">{m.mine ? 'Você' : otherName} · {hour(m.created_at)}</p>
              {!m.mine && m.alert === 'dinheiro' && !m.removed && (
                <p className="mt-1 rounded-lg bg-hoje-100 p-2 text-sm text-stone-900" data-testid="money-alert">Atenção: esta mensagem fala de Pix, dinheiro ou dados bancários. Só pague depois do serviço feito ou do produto em mãos.</p>
              )}
              {!m.mine && !m.removed && (reported.includes(m.id)
                ? <p className="mt-1 text-xs text-stone-600">Denúncia enviada.</p>
                : reporting === m.id
                  ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {REASONS.map((r) => (
                        <button key={r.key} type="button" className="btn-ghost min-h-9 px-2 text-xs" onClick={() => start(async () => {
                          const x = await reportMessage(m.id, r.key);
                          if (x.error) setErr(x.error); else { setReported((v) => [...v, m.id]); setReporting(null); }
                        })}>{r.label}</button>
                      ))}
                    </div>
                  )
                  : <button type="button" className="mt-1 text-xs text-stone-600 underline" onClick={() => setReporting(m.id)}>Denunciar</button>)}
            </div>
          </li>
        ))}
      </ol>
      <div ref={end} />
      {err && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900" data-testid="chat-error">{err}</p>}
      {blocked
        ? <p className="card p-4 text-stone-700">Não é possível mandar mensagens nesta conversa.</p>
        : (
          <form onSubmit={send} className="sticky bottom-20 flex items-end gap-2 rounded-2xl bg-paper py-2 md:bottom-2">
            <label htmlFor="msg" className="sr-only">Mensagem</label>
            <textarea id="msg" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className="input min-h-12 flex-1"
              placeholder="Escreva uma mensagem" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e); } }} />
            <button type="submit" className="btn-primary min-h-12 px-4" disabled={pending || !text.trim()} data-testid="send">Enviar</button>
          </form>
        )}
    </div>
  );
}
