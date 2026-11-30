'use client';
import { shrinkImage } from '@/lib/shrink-image';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { pollMessages, reportMessage, sendMessage } from '@/app/mensagens/actions';
import type { MessageRow } from '@/lib/social';
import { AUDIO_MAX_SECONDS, durationLabel } from '@/lib/message-media';

const REASONS = [
  { key: 'golpe', label: 'Golpe ou pedido de dinheiro' }, { key: 'ofensa', label: 'Ofensa' },
  { key: 'assedio', label: 'Assédio' }, { key: 'spam', label: 'Propaganda repetida' }, { key: 'outro', label: 'Outro' },
];
const hour = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Campo_Grande' });

/** Conversa: mostra as mensagens, busca as novas a cada poucos segundos e envia. */
type Attach = { kind: 'foto' | 'audio'; path: string; seconds?: number; preview: string };

async function upload(file: Blob, kind: 'foto' | 'audio', name: string): Promise<string> {
  const fd = new FormData();
  fd.append('file', file, name);
  fd.append('kind', kind);
  const r = await fetch('/api/mensagens/arquivo', { method: 'POST', body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.path) throw new Error(j.error ?? 'Não foi possível enviar o arquivo.');
  return j.path as string;
}

/** Conversa (1:1 ou grupo): mostra as mensagens, busca as novas a cada poucos segundos e envia texto, foto ou áudio. */
export function Chat({ conversation, initial, otherName, blocked, isGroup = false }: { conversation: string; initial: MessageRow[]; otherName: string; blocked: boolean; isGroup?: boolean }) {
  const [attach, setAttach] = useState<Attach | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rec, setRec] = useState<{ started: number; secs: number } | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const photo = useRef<HTMLInputElement>(null);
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
    if (!body && !attach) return;
    setErr(null);
    start(async () => {
      const r = await sendMessage(conversation, body, last.current, attach ? { kind: attach.kind, path: attach.path, seconds: attach.seconds } : undefined);
      if (r.error) { setErr(r.error); return; }
      setText('');
      if (attach) URL.revokeObjectURL(attach.preview);
      setAttach(null);
      merge(r.messages);
    });
  }

  async function pickPhoto(f: File | undefined) {
    if (!f) return;
    setErr(null); setBusy('Enviando a foto…');
    try {
      const small = await shrinkImage(f);
      const path = await upload(small, 'foto', small.name);
      setAttach({ kind: 'foto', path, preview: URL.createObjectURL(f) });
    } catch (x) { setErr(x instanceof Error ? x.message : 'Não foi possível enviar a foto.'); }
    finally { setBusy(null); if (photo.current) photo.current.value = ''; }
  }

  async function startRec() {
    setErr(null);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) { setErr('Este navegador não grava áudio. Tente pelo Chrome ou Safari atualizados.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
      const mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 64000 } : undefined);
      chunks.current = [];
      mr.ondataavailable = (ev) => { if (ev.data.size) chunks.current.push(ev.data); };
      const began = Date.now();
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const secs = Math.min(AUDIO_MAX_SECONDS, Math.max(1, Math.round((Date.now() - began) / 1000)));
        const blob = new Blob(chunks.current, { type: mr.mimeType || 'audio/webm' });
        setRec(null);
        if (blob.size < 200) return;
        setBusy('Enviando o áudio…');
        try {
          const path = await upload(blob, 'audio', 'audio');
          setAttach({ kind: 'audio', path, seconds: secs, preview: URL.createObjectURL(blob) });
        } catch (x) { setErr(x instanceof Error ? x.message : 'Não foi possível enviar o áudio.'); }
        finally { setBusy(null); }
      };
      recorder.current = mr;
      mr.start(1000);
      setRec({ started: began, secs: 0 });
    } catch { setErr('Libere o microfone para gravar o áudio.'); }
  }
  const stopRec = () => { if (recorder.current?.state === 'recording') recorder.current.stop(); };
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => {
      const secs = Math.round((Date.now() - rec.started) / 1000);
      setRec((r) => r && { ...r, secs });
      if (secs >= AUDIO_MAX_SECONDS) stopRec();
    }, 500);
    return () => clearInterval(t);
  }, [rec?.started]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3">
      <p className="safety p-3 text-sm">Nunca mande Pix, dinheiro adiantado ou dados do cartão para quem você não conhece. A conversa fica registrada no Próximo.</p>
      <ol className="space-y-2" aria-label={`Conversa com ${otherName}`} data-testid="messages">
        {msgs.length === 0 && <li className="text-center text-sm text-stone-600">Comece a conversa com uma mensagem.</li>}
        {msgs.map((m) => m.system ? (
          <li key={m.id} className="text-center text-sm text-stone-600" data-testid="message-system">{m.body}</li>
        ) : (
          <li key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`} data-testid="message">
            <div className={`max-w-[85%] rounded-2xl px-3 py-2 ${m.mine ? 'bg-brand-100 text-stone-900' : 'bg-surface text-stone-900 ring-1 ring-line'}`}>
              {m.removed
                ? <p className="text-sm italic text-stone-600">Mensagem removida pela equipe.</p>
                : (
                  <>
                    {m.media_kind === 'foto' && (m.media_url
                      ? <a href={m.media_url} target="_blank" rel="noopener noreferrer"><img src={m.media_url} alt={`Foto enviada por ${m.mine ? 'você' : m.sender_name}`} loading="lazy" decoding="async" className="max-h-72 rounded-xl" data-testid="message-photo" /></a>
                      : <p className="text-sm italic text-stone-600">Foto indisponível.</p>)}
                    {m.media_kind === 'audio' && (m.media_url
                      ? <span className="flex items-center gap-2"><audio controls preload="metadata" src={m.media_url} className="max-w-full" data-testid="message-audio" /><span className="text-xs text-stone-600">{durationLabel(m.media_seconds)}</span></span>
                      : <p className="text-sm italic text-stone-600">Áudio indisponível.</p>)}
                    {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  </>
                )}
              <p className="mt-1 text-xs text-stone-600">{m.mine ? 'Você' : isGroup ? m.sender_name : otherName} · {hour(m.created_at)}</p>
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
          <form onSubmit={send} className="sticky bottom-20 space-y-2 rounded-2xl bg-paper py-2 md:bottom-2">
            {(attach || busy || rec) && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface p-2 ring-1 ring-line" data-testid="chat-attach">
                {rec && <p role="status" className="font-semibold text-red-800">Gravando {durationLabel(rec.secs)} de {durationLabel(AUDIO_MAX_SECONDS)}</p>}
                {busy && <p role="status" className="text-stone-700">{busy}</p>}
                {attach?.kind === 'foto' && <img src={attach.preview} alt="Foto escolhida" className="h-16 w-16 rounded-lg object-cover" />}
                {attach?.kind === 'audio' && <audio controls src={attach.preview} className="max-w-full" />}
                {attach && <button type="button" className="btn-ghost min-h-11 px-3 text-sm" onClick={() => { URL.revokeObjectURL(attach.preview); setAttach(null); }}>Tirar</button>}
              </div>
            )}
            <div className="flex gap-2">
              <input ref={photo} type="file" accept="image/jpeg,image/png,image/webp,image/heic" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="chat-photo-input"
                onChange={(e) => pickPhoto(e.target.files?.[0])} />
              <button type="button" className="btn-outline min-h-11 px-3 text-sm" onClick={() => photo.current?.click()} disabled={!!busy || !!rec || !!attach} data-testid="chat-photo">Foto</button>
              {rec
                ? <button type="button" className="btn-danger min-h-11 px-3 text-sm" onClick={stopRec} data-testid="chat-audio-stop">Parar</button>
                : <button type="button" className="btn-outline min-h-11 px-3 text-sm" onClick={startRec} disabled={!!busy || !!attach} data-testid="chat-audio">Áudio</button>}
            </div>
            <div className="flex items-end gap-2">
              <label htmlFor="msg" className="sr-only">Mensagem</label>
              <textarea id="msg" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className="input min-h-12 min-w-0 flex-1"
                placeholder={attach ? 'Legenda (opcional)' : 'Escreva uma mensagem'} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e); } }} />
              <button type="submit" className="btn-primary min-h-12 px-4" disabled={pending || !!busy || !!rec || (!text.trim() && !attach)} data-testid="send">Enviar</button>
            </div>
          </form>
        )}
    </div>
  );
}
