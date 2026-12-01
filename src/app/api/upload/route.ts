import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { createClient } from '@/lib/supabase/server';
import { hitLimit } from '@/lib/rate-limit';
import { photoUrl } from '@/lib/data';

const MAX_INPUT = 8 * 1024 * 1024;
const ALLOWED = new Set(['jpeg', 'png', 'webp']);
const MAX_WORK_PHOTOS = 6;

/** Recebe a imagem, confere o formato real, reprocessa para WebP (remove EXIF/GPS)
 *  e grava na pasta do próprio usuário (política de storage). */
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Entre para enviar fotos' }, { status: 401 });
  if (!(await hitLimit('upload', user.id, 30, 3600))) {
    return NextResponse.json({ error: 'Muitos envios. Aguarde um pouco.' }, { status: 429 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  const k = form?.get('kind');
  const kind = k === 'work' ? 'work' : k === 'post' ? 'post' : k === 'product' ? 'product' : k === 'member' ? 'member' : k === 'cover' ? 'cover' : k === 'shopcover' ? 'shopcover' : k === 'cphoto' ? 'cphoto' : k === 'ccover' ? 'ccover' : 'profile';
  if (!(file instanceof File)) return NextResponse.json({ error: 'Selecione uma imagem' }, { status: 400 });
  if (file.size > MAX_INPUT) return NextResponse.json({ error: 'A imagem deve ter até 8 MB' }, { status: 413 });

  // Fotos de produtos e da logo da loja: qualquer conta (o anúncio confere a loja e a pasta do dono).
  // Fotos da comunidade: qualquer conta (pedidos de indicação também levam fotos). A publicação valida o tipo e a autoria.
  const { data: profile } = await supabase.from('provider_profiles').select('id, photo_path, status').eq('id', user.id).maybeSingle();
  if (!profile && kind !== 'post' && kind !== 'product' && kind !== 'member' && kind !== 'cover' && kind !== 'shopcover' && kind !== 'cphoto' && kind !== 'ccover') return NextResponse.json({ error: 'Perfil não encontrado' }, { status: 404 });
  if (kind === 'work') {
    const { count } = await supabase.from('provider_work_photos').select('id', { count: 'exact', head: true }).eq('provider_id', user.id);
    if ((count ?? 0) >= MAX_WORK_PHOTOS) return NextResponse.json({ error: `Limite de ${MAX_WORK_PHOTOS} fotos de trabalhos` }, { status: 400 });
  }

  let out: Buffer;
  try {
    const input = Buffer.from(await file.arrayBuffer());
    const meta = await sharp(input).metadata();
    if (!meta.format || !ALLOWED.has(meta.format)) {
      return NextResponse.json({ error: 'Envie uma imagem JPG, PNG ou WebP' }, { status: 415 });
    }
    if ((meta.width ?? 0) * (meta.height ?? 0) > 50_000_000) {
      return NextResponse.json({ error: 'Imagem com resolução muito alta' }, { status: 413 });
    }
    const square = kind === 'profile' || kind === 'member' || kind === 'cphoto';
    const size = square ? 480 : 1440;
    // .rotate() aplica a orientação; sem .withMetadata() o sharp descarta EXIF (inclui GPS).
    out = kind === 'cover' || kind === 'shopcover' || kind === 'ccover'
      // Capa do perfil ou da loja: faixa larga 3:1, cortada no centro.
      ? await sharp(input).rotate().resize({ width: 1500, height: 500, fit: 'cover' }).webp({ quality: 74 }).toBuffer()
      : await sharp(input).rotate().resize({ width: size, height: size, fit: square ? 'cover' : 'inside', withoutEnlargement: !square })
        .webp({ quality: 76 }).toBuffer();
  } catch {
    return NextResponse.json({ error: 'Arquivo de imagem inválido' }, { status: 415 });
  }

  const path = `${user.id}/${kind}-${crypto.randomUUID()}.webp`; // member-<uuid>.webp para a foto da conta
  const bucket = kind === 'post' ? 'post-media' : kind === 'product' || kind === 'shopcover' ? 'product-media' : 'profile-photos';
  const { error: upErr } = await supabase.storage.from(bucket).upload(path, out, { contentType: 'image/webp', upsert: false });
  if (upErr) return NextResponse.json({ error: 'Falha ao salvar a imagem' }, { status: 500 });
  // Foto de publicação: só o arquivo; a publicação é criada depois, com todas as mídias.
  if (kind === 'post' || kind === 'product' || kind === 'shopcover') return NextResponse.json({ path });
  // Foto e capa de grupo (V5, Fase 4): só o arquivo; o administrador grava ao salvar o grupo.
  if (kind === 'cphoto' || kind === 'ccover') return NextResponse.json({ path, url: photoUrl(path) });

  // Foto da conta (V5): vale para quem não tem perfil profissional publicado; fica no nome público.
  if (kind === 'member') {
    const { data: nm } = await supabase.from('member_names').select('photo_path').eq('user_id', user.id).maybeSingle();
    if (!nm) {
      await supabase.storage.from(bucket).remove([path]);
      return NextResponse.json({ error: 'Complete seu cadastro antes de pôr a foto.' }, { status: 409 });
    }
    const { error } = await supabase.from('member_names').update({ photo_path: path }).eq('user_id', user.id);
    if (error) { await supabase.storage.from(bucket).remove([path]); return NextResponse.json({ error: 'Falha ao salvar a foto' }, { status: 500 }); }
    if (nm.photo_path) await supabase.storage.from(bucket).remove([nm.photo_path]);
    return NextResponse.json({ path, url: photoUrl(path) });
  }
  // Capa do perfil profissional (V5, Fase 3): qualquer conta.
  if (kind === 'cover') {
    const { data: cur } = await supabase.from('public_profiles').select('cover_path').eq('user_id', user.id).maybeSingle();
    const { error } = cur
      ? await supabase.from('public_profiles').update({ cover_path: path }).eq('user_id', user.id)
      : await supabase.from('public_profiles').insert({ user_id: user.id, cover_path: path });
    if (error) { await supabase.storage.from(bucket).remove([path]); return NextResponse.json({ error: 'Falha ao salvar a capa' }, { status: 500 }); }
    if (cur?.cover_path) await supabase.storage.from(bucket).remove([cur.cover_path]);
    return NextResponse.json({ path, url: photoUrl(path) });
  }
  if (kind === 'profile' && profile) {
    await supabase.from('provider_profiles').update({ photo_path: path }).eq('id', user.id);
    if (profile.photo_path) await supabase.storage.from('profile-photos').remove([profile.photo_path]);
    return NextResponse.json({ path, url: photoUrl(path) });
  }
  const { data: row } = await supabase.from('provider_work_photos').insert({ provider_id: user.id, path }).select('id').single();
  return NextResponse.json({ id: row?.id, path, url: photoUrl(path) });
}
