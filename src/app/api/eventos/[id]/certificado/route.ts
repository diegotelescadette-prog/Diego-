import { NextResponse } from 'next/server';
import { certificatePdf, type CertificateInput } from '@/lib/certificate-pdf';
import { createClient } from '@/lib/supabase/server';
import { siteUrl } from '@/lib/site';

/** Certificado em PDF para quem esteve presente (check-in), depois do fim do evento. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
  const { data } = await (await createClient()).rpc('certificate_data', { p_event: id });
  if (!data) return NextResponse.json({ error: 'O certificado fica disponível depois do evento, para quem fez o check-in.' }, { status: 404 });
  const c = data as CertificateInput;
  const pdf = await certificatePdf(c, `${await siteUrl()}/certificado/${c.code}`);
  return new NextResponse(Buffer.from(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="certificado-proximo.pdf"', 'Cache-Control': 'no-store' },
  });
}
