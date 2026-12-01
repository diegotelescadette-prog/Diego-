import Link from 'next/link';
import { Glyph } from './CategoryIcon';
import { NAV_ICONS } from '@/lib/nav';

const BOLT = 'M13 2 4 14h7l-1 8 9-12h-7z';
const DOC = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';

/** Atalhos da Início, numa faixa só (como os Momentos): trabalho e currículo primeiro, depois serviços, comércio e comunidade. */
const AREAS: { key: string; label: string; href: string; tone: string; d: string }[] = [
  { key: 'vagas', label: 'Vagas', href: '/vagas', tone: 'mod-trabalho', d: NAV_ICONS.briefcase },
  { key: 'curriculo', label: 'Meu currículo', href: '/curriculo', tone: 'mod-trabalho', d: DOC },
  { key: 'anunciar', label: 'Anunciar vaga', href: '/vagas/nova', tone: 'mod-trabalho', d: NAV_ICONS.megaphone },
  { key: 'servicos', label: 'Serviços', href: '/servicos', tone: 'mod-servicos', d: NAV_ICONS.search },
  { key: 'hoje', label: 'Para hoje', href: '/hoje', tone: 'mod-hoje', d: BOLT },
  { key: 'prestar', label: 'Sou prestador', href: '/sou-prestador', tone: 'mod-servicos', d: NAV_ICONS.tool },
  { key: 'comercio', label: 'Comércio', href: '/comercio', tone: 'mod-comercio', d: NAV_ICONS.tag },
  { key: 'comunidade', label: 'Comunidade', href: '/comunidade', tone: 'mod-comunidade', d: NAV_ICONS.users },
];

export function AreasStrip() {
  return (
    <nav aria-label="Áreas do app" className="areas-strip" data-testid="home-areas">
      {AREAS.map((a) => (
        <Link key={a.key} href={a.href} className="area-chip" data-testid={`area-${a.key}`}>
          <span className={`area-ic ${a.tone}`} aria-hidden="true"><Glyph d={a.d} size={24} /></span>
          <span className="area-label">{a.label}</span>
        </Link>
      ))}
    </nav>
  );
}
