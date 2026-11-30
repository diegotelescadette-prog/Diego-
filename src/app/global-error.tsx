'use client';
import { useEffect } from 'react';
import { sendClientError } from '@/lib/send-error';

/** Erro no próprio esqueleto do app: página mínima, sem depender do layout. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { sendClientError(error); }, [error]);
  return (
    <html lang="pt-BR">
      <body style={{ fontFamily: 'system-ui, sans-serif', background: '#faf7f2', color: '#1c1a17', padding: 24 }}>
        <div role="alert" style={{ maxWidth: 420, margin: '40px auto', textAlign: 'center' }}>
          <h1 style={{ fontSize: 22 }}>Algo deu errado</h1>
          <p>Não conseguimos abrir o app agora. A equipe já foi avisada.</p>
          <button onClick={reset} style={{ marginTop: 16, padding: '12px 20px', borderRadius: 999, border: 0, background: '#1c1a17', color: '#fff', fontWeight: 600 }}>Tentar novamente</button>
        </div>
      </body>
    </html>
  );
}
