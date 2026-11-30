import Link from 'next/link';
import { Glyph } from './CategoryIcon';
import { FIRST_GOALS, NAV_ICONS, type FirstGoal } from '@/lib/nav';

const BOLT = 'M13 2 4 14h7l-1 8 9-12h-7z';

/** Cor de cada módulo na grade (fundo suave e ícone, paleta Canteiro). */
const TILE_TONE: Record<FirstGoal, string> = {
  servico: 'mod-servicos', prestar: 'mod-servicos', emprego: 'mod-trabalho', vaga: 'mod-trabalho', comercio: 'mod-comercio', comunidade: 'mod-comunidade',
};
/** Uma linha de explicação por botão. */
const TILE_TEXT: Record<FirstGoal, string> = {
  servico: 'Profissional verificado perto de você',
  prestar: 'Seu painel de prestador e seus pedidos',
  emprego: 'Vagas e meu currículo',
  vaga: 'Publicar vaga e minhas vagas',
  comercio: 'Comprar perto de mim ou anunciar produto',
  comunidade: 'O dia a dia da cidade e os momentos',
};

/** As seis áreas do app (serviços, trabalho e currículo, vagas, comércio, comunidade) e o "Preciso para hoje". */
export function AreasGrid() {
  return (
    <section aria-labelledby="grade-t">
      <h2 id="grade-t" className="sr-only">O que você quer fazer</h2>
      <ul className="home-grid" data-testid="home-grid">
        {FIRST_GOALS.map((g) => (
          <li key={g.key}>
            <Link href={g.href} className="home-tile" data-testid={`home-${g.key}`}>
              <span className={`ic ic-md ${TILE_TONE[g.key]}`} aria-hidden="true"><Glyph d={NAV_ICONS[g.icon]} size={22} /></span>
              <span className="serif text-lg leading-snug text-stone-900">{g.label}</span>
              <span className="text-sm text-stone-600">{TILE_TEXT[g.key]}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/hoje" className="btn-hoje mt-3 min-h-12 w-full px-4" data-testid="cta-hoje"><Glyph d={BOLT} size={18} />Preciso para hoje</Link>
    </section>
  );
}
