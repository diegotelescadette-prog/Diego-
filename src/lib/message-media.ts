/** Regras dos arquivos de mensagem que valem no navegador e no servidor. */
export const AUDIO_MAX_SECONDS = 120;
export const AUDIO_MAX_BYTES = 3 * 1024 * 1024;

/** Formato do áudio pelos primeiros bytes (não confia no tipo informado pelo navegador). */
export function audioType(b: Uint8Array): { mime: string; ext: string } | null {
  if (b.length < 12) return null;
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return { mime: 'audio/webm', ext: 'webm' };
  if (at(0, 0x4f, 0x67, 0x67, 0x53)) return { mime: 'audio/ogg', ext: 'ogg' };
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return { mime: 'audio/mp4', ext: 'm4a' };
  if (at(0, 0x49, 0x44, 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return { mime: 'audio/mpeg', ext: 'mp3' };
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return { mime: 'audio/aac', ext: 'aac' };
  return null;
}

/** "0:07", "1:30". */
export function durationLabel(s: number | null | undefined): string {
  const n = Math.max(0, Math.round(Number(s) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}
