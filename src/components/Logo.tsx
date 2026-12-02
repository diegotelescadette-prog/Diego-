import { APP_NAME } from '@/config/brand';

/** Símbolo do Ágape (2026-12-02): coração com sol nascendo, família, cruz e livro aberto, em dourado sobre verde-escuro. */
export function LogoMark({ className = 'h-8 w-8' }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/logo-mark.png" alt="" aria-hidden="true" width={32} height={32} className={`${className} flex-none rounded-[22%]`} />;
}

/** Logo completa: símbolo + "ágape" em minúsculas. */
export function Logo() {
  const name = APP_NAME.toLocaleLowerCase('pt-BR');
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap" aria-label={name}>
      <LogoMark />
      <span aria-hidden="true" className="serif text-[24px] font-bold leading-none tracking-tight text-brand-800">{name}</span>
    </span>
  );
}
