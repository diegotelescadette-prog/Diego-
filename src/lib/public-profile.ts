import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { photoUrl } from '@/lib/data';
import { toPublicProfile, type PublicProfile } from '@/lib/public-profile-shared';

/** Perfil profissional como quem vê pode ver (null sem conta, com bloqueio ou se a conta não existe). */
export async function getPublicProfile(userId: string): Promise<PublicProfile | null> {
  if (!/^[0-9a-f-]{36}$/.test(userId)) return null;
  const { data } = await (await createClient()).rpc('public_profile', { p_user: userId });
  return toPublicProfile(data as Record<string, unknown> | null, photoUrl);
}

/** Foto pública de uma pessoa (perfil profissional publicado ou foto da conta). */
export async function getPublicPhoto(userId: string): Promise<string | null> {
  const { data } = await (await createClient()).rpc('public_photo', { p_user: userId });
  return photoUrl((data as string | null) ?? null);
}
