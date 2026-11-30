import { NextResponse } from 'next/server';
import { clientKey, hitLimit } from '@/lib/rate-limit';
import { reportError } from '@/lib/report-error';

/** Erro que aconteceu na tela de alguém: a página de erro manda para cá (sem dados da pessoa). */
export async function POST(req: Request) {
  if (!(await hitLimit('erro-app', await clientKey(), 20, 3600))) return new NextResponse(null, { status: 204 });
  const body = await req.json().catch(() => null) as { message?: unknown; path?: unknown; digest?: unknown } | null;
  if (!body || typeof body.message !== 'string') return NextResponse.json({ error: 'inválido' }, { status: 400 });
  const path = typeof body.path === 'string' && body.path.startsWith('/') ? body.path : null;
  const digest = typeof body.digest === 'string' ? body.digest : null;
  await reportError('navegador', body.message, path, digest);
  return new NextResponse(null, { status: 204 });
}
