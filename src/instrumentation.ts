import type { Instrumentation } from 'next';

export async function register() {}

/** Erro no servidor (página, ação ou rota): registra para o aviso de erro do admin. */
export const onRequestError: Instrumentation.onRequestError = async (err, request) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const e = err as Error & { digest?: string };
  // Redirecionamentos e "não encontrado" do Next não são erros.
  if (e.digest?.startsWith('NEXT_REDIRECT') || e.digest?.startsWith('NEXT_HTTP_ERROR_FALLBACK') || e.digest === 'NEXT_NOT_FOUND') return;
  const { reportError } = await import('@/lib/report-error');
  await reportError('servidor', e.message || String(err), request.path, e.digest ?? null);
};
