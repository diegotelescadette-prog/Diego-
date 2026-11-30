import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { createClient } from '@/lib/supabase/server';
import { hitLimit } from '@/lib/rate-limit';
import { audioType, AUDIO_MAX_BYTES } from '@/lib/message-media';

const PHOTO_MAX = 8 * 1024 * 1024;

/**
 * Arquivo de mensagem: foto (reprocessada em WebP, sem EXIF/GPS) ou áudio (formato conferido pelos primeiros bytes, até 3 MB).
 * Grava na pasta da própria conta, em área privada. A mensagem só é criada depois, pelo envio.
 */
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Entre para enviar arquivos' }, { status: 401 });
  if (!(await hitLimit('msg-file', user.id, 60, 3600))) return NextResponse.json({ error: 'Muitos envios. Aguarde um pouco.' }, { status: 429 });
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  const kind = form?.get('kind') === 'audio' ? 'audio' : 'foto';
  if (!(file instanceof File)) return NextResponse.json({ error: 'Escolha um arquivo' }, { status: 400 });
  const input = Buffer.from(await file.arrayBuffer());
  let out: Buffer; let contentType: string; let ext: string;
  if (kind === 'foto') {
    if (input.length > PHOTO_MAX) return NextResponse.json({ error: 'A foto deve ter até 8 MB' }, { status: 413 });
    try {
      const meta = await sharp(input).metadata();
      if (!meta.format || !['jpeg', 'png', 'webp', 'heif'].includes(meta.format)) return NextResponse.json({ error: 'Envie uma foto JPG, PNG ou WebP' }, { status: 415 });
      if ((meta.width ?? 0) * (meta.height ?? 0) > 50_000_000) return NextResponse.json({ error: 'Foto com resolução muito alta' }, { status: 413 });
      out = await sharp(input).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    } catch {
      return NextResponse.json({ error: 'Arquivo de imagem inválido' }, { status: 415 });
    }
    contentType = 'image/webp'; ext = 'webp';
  } else {
    if (input.length > AUDIO_MAX_BYTES) return NextResponse.json({ error: 'O áudio pode ter até 2 minutos' }, { status: 413 });
    const t = audioType(input);
    if (!t) return NextResponse.json({ error: 'Formato de áudio não aceito' }, { status: 415 });
    out = input; contentType = t.mime; ext = t.ext;
  }
  const path = `${user.id}/${kind}-${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from('message-media').upload(path, out, { contentType, upsert: false });
  if (error) return NextResponse.json({ error: 'Falha ao salvar o arquivo' }, { status: 500 });
  return NextResponse.json({ path });
}
