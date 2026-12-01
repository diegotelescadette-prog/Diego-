import type { MetadataRoute } from 'next';

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://appproximo.com.br').replace(/\/$/, '');

/** Buscadores: só as páginas abertas sem conta interessam; links pessoais (acompanhar, certificado) e a API ficam de fora. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/auth/', '/acompanhar/', '/certificado/', '/redefinir-senha', '/verifique-email'] },
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
