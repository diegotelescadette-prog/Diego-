// Perfil profissional (V5, Fase 3): tipos e limites. Módulo puro (servidor, navegador e testes).

export interface ProExperience { role: string; company: string; start: string; end: string; current: boolean; description: string | null }
export interface ProEducation { course: string; school: string | null; end: string | null; status: string | null }
export interface ProCertification { name: string; issuer: string | null; year: string | null }
export interface PublicProfile {
  headline: string | null; about: string | null; cover: string | null;
  openToWork: boolean; workRoles: string[];
  showExperience: boolean; showEducation: boolean; showSkills: boolean;
  experiences: ProExperience[]; education: ProEducation[]; certifications: ProCertification[]; skills: string[];
}

export const PRO_LIMITS = { headline: 100, about: 1500, roles: 3, role: 60 } as const;

/** Abas do perfil, na ordem do V5. Quem visita só vê as que têm conteúdo. */
export type ProTab = 'publicacoes' | 'trabalhos' | 'sobre' | 'experiencia' | 'habilidades' | 'recomendacoes' | 'portfolio';
export const PRO_TAB_LABEL: Record<ProTab, string> = {
  publicacoes: 'Publicações', trabalhos: 'Trabalhos', sobre: 'Sobre', experiencia: 'Experiência',
  habilidades: 'Habilidades', recomendacoes: 'Recomendações', portfolio: 'Portfólio',
};

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
/** "2023-04" → "abr 2023"; "2023" → "2023". */
export function monthLabel(v: string | null | undefined): string {
  if (!v) return '';
  const [y, m] = v.split('-');
  return m ? `${MONTHS[Number(m) - 1] ?? ''} ${y}`.trim() : y;
}
/** "abr 2021 – atual" / "jan 2019 – dez 2020". */
export function periodText(e: { start: string; end: string; current: boolean }): string {
  const a = monthLabel(e.start);
  const b = e.current ? 'atual' : monthLabel(e.end);
  return a && b ? `${a} – ${b}` : a || b;
}

export function emptyPublicProfile(): PublicProfile {
  return { headline: null, about: null, cover: null, openToWork: false, workRoles: [], showExperience: false, showEducation: false, showSkills: false,
    experiences: [], education: [], certifications: [], skills: [] };
}

/** Converte a resposta de public_profile(); `cover` vira URL com a função dada. */
export function toPublicProfile(raw: Record<string, unknown> | null, url: (p: string | null) => string | null): PublicProfile | null {
  if (!raw) return null;
  const arr = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : []);
  return {
    headline: (raw.headline as string) || null, about: (raw.about as string) || null, cover: url((raw.cover_path as string) ?? null),
    openToWork: !!raw.open_to_work, workRoles: arr<string>(raw.work_roles),
    showExperience: !!raw.show_experience, showEducation: !!raw.show_education, showSkills: !!raw.show_skills,
    experiences: arr<ProExperience>(raw.experiences), education: arr<ProEducation>(raw.education),
    certifications: arr<ProCertification>(raw.certifications), skills: arr<string>(raw.skills),
  };
}

export type RecRelation = 'cliente' | 'colega' | 'conexao';
export const REC_RELATION: Record<RecRelation, string> = { cliente: 'Foi cliente', colega: 'Trabalhou junto', conexao: 'Conhece pessoalmente' };
export const REC_REPORT_REASON: Record<string, string> = { falsa: 'Parece falsa', ofensiva: 'Ofensiva', spam: 'Propaganda ou spam', outro: 'Outro motivo' };
export const REC_LIMITS = { min: 20, max: 600 } as const;
export interface SkillEndorsement { skill: string; total: number; mine: boolean; names: string[] }
export interface ProfileRecommendation {
  id: string; authorId: string; authorName: string; authorPhoto: string | null; relation: RecRelation; body: string;
  status: 'visivel' | 'oculta' | 'em_analise' | 'removida'; createdAt: string; network: boolean; mine: boolean;
}
