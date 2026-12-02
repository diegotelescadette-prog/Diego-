import { instagramUrl } from '@/lib/instagram';

/** Botão "@nome no Instagram": abre o perfil no app ou no site do Instagram. */
export function InstagramLink({ handle, className = 'btn-outline min-h-11 px-4' }: { handle: string; className?: string }) {
  return (
    <a href={instagramUrl(handle)} target="_blank" rel="noopener noreferrer" className={className} data-testid="instagram-link">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="1" fill="currentColor" /></svg>
      <span>@{handle}</span>
    </a>
  );
}
