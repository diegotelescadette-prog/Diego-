import Link from 'next/link';
import { Glyph } from './CategoryIcon';
import { NAV_ICONS } from '@/lib/nav';

const BOLT = 'M13 2 4 14h7l-1 8 9-12h-7z';
const DOC = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const DOTS = 'M5 12h.01M12 12h.01M19 12h.01';

type Area = { key: string; label: string; href: string; tone: string; d: string; group: 'trabalho' | 'encontrar' | 'profissional' };

/** Atalhos da Início: trabalho e currículo primeiro, depois serviços, comércio e comunidade. */
export const AREAS: Area[] = [
  { key: 'vagas', label: 'Vagas', href: '/vagas', tone: 'mod-trabalho', d: NAV_ICONS.briefcase, group: 'trabalho' },
  { key: 'curriculo', label: 'Meu currículo', href: '/curriculo', tone: 'mod-trabalho', d: DOC, group: 'trabalho' },
  { key: 'anunciar', label: 'Anunciar vaga', href: '/vagas/nova', tone: 'mod-trabalho', d: NAV_ICONS.megaphone, group: 'trabalho' },
  { key: 'servicos', label: 'Serviços', href: '/servicos', tone: 'mod-servicos', d: NAV_ICONS.search, group: 'encontrar' },
  { key: 'hoje', label: 'Para hoje', href: '/hoje', tone: 'mod-hoje', d: BOLT, group: 'encontrar' },
  { key: 'comercio', label: 'Comércio', href: '/comercio', tone: 'mod-comercio', d: NAV_ICONS.tag, group: 'encontrar' },
  { key: 'comunidade', label: 'Comunidade', href: '/comunidade', tone: 'mod-comunidade', d: NAV_ICONS.users, group: 'encontrar' },
  { key: 'prestar', label: 'Sou prestador', href: '/sou-prestador', tone: 'mod-servicos', d: NAV_ICONS.tool, group: 'profissional' },
];

/** Os três que ficam sempre à mostra no celular e no tablet; o resto entra em "Mais". */
const MAIN = ['vagas', 'curriculo', 'servicos'];

/**
 * Celular e tablet: uma linha de botões pequenos (Vagas em dourado, Meu currículo, Serviços e Mais).
 * "Mais" abre a lista com as outras áreas. No computador largo some, porque as áreas ficam na coluna da esquerda.
 */
export function AreasStrip() {
  const main = MAIN.map((k) => AREAS.find((a) => a.key === k)!);
  const rest = AREAS.filter((a) => !MAIN.includes(a.key));
  return (
    <nav aria-label="Áreas do app" className="quick-areas" data-testid="home-areas">
      {main.map((a) => (
        <Link key={a.key} href={a.href} className={`quick-area${a.key === 'vagas' ? ' quick-gold' : ''}`} data-testid={`area-${a.key}`}>
          <Glyph d={a.d} size={18} />{a.label}
        </Link>
      ))}
      <details className="quick-more" data-testid="area-mais">
        <summary className="quick-area"><Glyph d={DOTS} size={18} />Mais</summary>
        <ul className="quick-more-list">
          {rest.map((a) => (
            <li key={a.key}>
              <Link href={a.href} className="quick-more-item" data-testid={`area-${a.key}`}>
                <span className={`quick-more-ic ${a.tone}`} aria-hidden="true"><Glyph d={a.d} size={18} /></span>{a.label}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </nav>
  );
}

const GROUPS: { key: Area['group']; label: string }[] = [
  { key: 'trabalho', label: 'Trabalho' },
  { key: 'encontrar', label: 'Encontrar' },
  { key: 'profissional', label: 'Para profissionais' },
];

/** Computador largo: todas as áreas numa coluna fixa à esquerda do feed, com Trabalho primeiro. */
export function AreasMenu() {
  return (
    <nav aria-label="Áreas do app" className="side-areas" data-testid="side-areas">
      {GROUPS.map((g) => (
        <div key={g.key}>
          <h2 className="side-areas-title">{g.label}</h2>
          <ul>
            {AREAS.filter((a) => a.group === g.key).map((a) => (
              <li key={a.key}>
                <Link href={a.href} className="side-area" data-testid={`side-${a.key}`}>
                  <span className={`side-area-ic ${a.tone}`} aria-hidden="true"><Glyph d={a.d} size={18} /></span>{a.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
