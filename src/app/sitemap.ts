import type { MetadataRoute } from 'next';

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://appproximo.com.br').replace(/\/$/, '');

/** Mapa do site para o Google: só as páginas que abrem sem conta (o resto pede login). */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages: [string, number][] = [['/', 1], ['/cadastrar', 0.8], ['/sou-prestador', 0.8], ['/entrar', 0.5], ['/privacidade', 0.3], ['/termos', 0.3]];
  return pages.map(([path, priority]) => ({ url: `${SITE}${path}`, changeFrequency: 'weekly', priority }));
}
