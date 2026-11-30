import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/** Registra um erro do app para o aviso de erro do admin. Nunca derruba quem chamou. */
export async function reportError(source: 'servidor' | 'navegador', message: string, path: string | null, digest: string | null) {
  try {
    await createAdminClient().rpc('log_app_error', {
      p_source: source, p_message: String(message ?? '').slice(0, 1000), p_path: path ? path.split('?')[0].slice(0, 200) : null, p_digest: digest ? digest.slice(0, 64) : null,
    });
  } catch { /* sem registro, segue */ }
}
