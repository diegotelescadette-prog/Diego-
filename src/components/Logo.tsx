import { APP_NAME } from '@/config/brand';

/** Pino de mapa com o sol nascendo dentro: "gente de confiança, perto de você". */
const PIN_SUN = 'M50 94C36 78 20 62 20 40a30 30 0 0 1 60 0c0 22-16 38-30 54ZM33 50h34v6H33ZM38 48a12 12 0 0 1 24 0ZM47 24h6v9h-6ZM31.5 31.8l4.2-4.2 6.4 6.4-4.2 4.2ZM68.5 31.8l-4.2-4.2-6.4 6.4 4.2 4.2Z';

/** Só o símbolo (pino com sol). Herda a cor do texto; o sol é recortado e mostra o fundo. */
export function LogoMark({ className = 'h-7 w-7 text-brand-500' }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true" focusable="false">
      <path fill="currentColor" fillRule="evenodd" d={PIN_SUN} />
    </svg>
  );
}

/** Logo completa: símbolo laranja + "próximo" em minúsculas. */
export function Logo() {
  const name = APP_NAME.toLocaleLowerCase('pt-BR');
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" aria-label={name}>
      <LogoMark />
      <span aria-hidden="true" className="serif text-[24px] font-bold leading-none tracking-tight text-ink">{name}</span>
    </span>
  );
}
