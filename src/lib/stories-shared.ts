// Regras dos Momentos usadas no servidor e no navegador.
export const STORY_LIMITS = { overlay: 80, reply: 500, caption: 200, photoMB: 8, videoMB: 50, videoSeconds: 30, photoSeconds: 6 } as const;

export type StoryAudience = 'publico' | 'conexoes';
export type OverlayStyle = 'claro' | 'escuro' | 'marca';
/** Estilos do texto sobre a imagem: fundo claro, escuro ou na cor da marca. */
export const OVERLAY_STYLES: { key: OverlayStyle; label: string }[] = [
  { key: 'claro', label: 'Fundo claro' },
  { key: 'escuro', label: 'Fundo escuro' },
  { key: 'marca', label: 'Laranja' },
];
