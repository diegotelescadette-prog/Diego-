import type { MetadataRoute } from 'next';
import { APP_NAME, PILOT_TAGLINE } from '@/config/brand';

/** App instalável: ícone na tela inicial, abre em tela cheia como um app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: PILOT_TAGLINE,
    lang: 'pt-BR',
    start_url: '/?origem=app',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#faf6ec',
    theme_color: '#165c3f',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
