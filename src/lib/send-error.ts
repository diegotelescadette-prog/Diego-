/** Manda o erro da tela para o aviso de erro do admin (uma vez por erro). */
export function sendClientError(error: Error & { digest?: string }) {
  try {
    const body = JSON.stringify({ message: error.message || 'Erro na tela', digest: error.digest ?? null, path: window.location.pathname });
    if (!navigator.sendBeacon?.('/api/erro', new Blob([body], { type: 'application/json' }))) {
      fetch('/api/erro', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
    }
  } catch { /* sem registro */ }
}
