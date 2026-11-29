import 'server-only';
import { PDFDocument, rgb, StandardFonts, type PDFFont } from 'pdf-lib';
import { durationLabel, EVENT_KIND_LABEL, ticketLabel, type EventKind } from '@/lib/events-shared';

export interface CertificateInput { name: string; code: string; title: string; kind: EventKind; speaker: string | null; organizer: string; starts_at: string; ends_at: string }

// As fontes padrão do PDF usam WinAnsi (português completo); o resto vira "?".
const safe = (s: string) => s.normalize('NFC').replace(/[^\x20-\x7E\xA0-\xFF•–—“”‘’€]/g, '?');
const INK = rgb(0x1f / 255, 0x17 / 255, 0x12 / 255);
const MUTED = rgb(0x6b / 255, 0x5a / 255, 0x4c / 255);
const BRAND = rgb(0xb8 / 255, 0x4a / 255, 0x0e / 255);
const TZ = 'America/Campo_Grande';

/** Certificado de participação (A4 deitado), com o código para validar em /certificado/<código>. */
export async function certificatePdf(c: CertificateInput, verifyUrl: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(safe(`Certificado - ${c.title}`));
  doc.setProducer('Próximo');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 841.89, H = 595.28;
  const page = doc.addPage([W, H]);
  page.drawRectangle({ x: 24, y: 24, width: W - 48, height: H - 48, borderColor: BRAND, borderWidth: 3 });
  const center = (text: string, y: number, f: PDFFont, size: number, color = INK) => {
    const t = safe(text);
    page.drawText(t, { x: (W - f.widthOfTextAtSize(t, size)) / 2, y, size, font: f, color });
  };
  const wrap = (text: string, f: PDFFont, size: number, width: number) => {
    const out: string[] = []; let cur = '';
    for (const word of safe(text).split(/\s+/)) {
      const next = cur ? `${cur} ${word}` : word;
      if (f.widthOfTextAtSize(next, size) > width && cur) { out.push(cur); cur = word; } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  const day = new Date(c.starts_at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ });
  center('próximo', H - 90, bold, 26, BRAND);
  center('CERTIFICADO DE PARTICIPAÇÃO', H - 150, bold, 28);
  center('Certificamos que', H - 205, font, 15, MUTED);
  center(c.name, H - 245, bold, 30);
  const body = `participou ${c.kind === 'curso' ? 'do' : c.kind === 'oficina' || c.kind === 'palestra' ? 'da' : 'do'} ${EVENT_KIND_LABEL[c.kind].toLowerCase()} “${c.title}”${c.speaker ? `, com ${c.speaker}` : ''}, organizado por ${c.organizer}, em ${day}, com duração de ${durationLabel(c.starts_at, c.ends_at)}.`;
  let y = H - 290;
  for (const line of wrap(body, font, 15, W - 200)) { center(line, y, font, 15); y -= 22; }
  center(`Código de validação: ${ticketLabel(c.code)}`, 110, bold, 12, MUTED);
  center(`Confira em ${verifyUrl}`, 92, font, 11, MUTED);
  center('Presença confirmada por check-in no evento. Próximo, rede de confiança de Campo Grande–MS.', 60, font, 10, MUTED);
  return doc.save();
}
