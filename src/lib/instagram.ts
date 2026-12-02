/** @ do Instagram: aceita "@nome", "nome" ou o link do perfil; guarda só o nome, em minúsculas. */
export const INSTAGRAM_RE = /^[a-z0-9._]{1,30}$/;

export function normalizeInstagram(raw: string): { value: string | null; error?: string } {
  let s = raw.trim();
  if (!s) return { value: null };
  s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?instagram\.com\//i, '').replace(/^@/, '').split(/[/?#]/)[0].toLowerCase();
  if (!INSTAGRAM_RE.test(s)) return { value: null, error: 'Use só o @ do Instagram (letras, números, ponto e _)' };
  return { value: s };
}

export const instagramUrl = (handle: string) => `https://www.instagram.com/${encodeURIComponent(handle)}/`;
