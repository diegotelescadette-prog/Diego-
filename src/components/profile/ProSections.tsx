import { periodText, type PublicProfile } from '@/lib/public-profile-shared';

const STATUS: Record<string, string> = { completo: 'Completo', cursando: 'Cursando', incompleto: 'Incompleto' };

/** Selo "Aberto a trabalho", com as funções que a pessoa procura. */
export function OpenToWork({ pro }: { pro: PublicProfile }) {
  if (!pro.openToWork) return null;
  return (
    <p className="open-to-work" data-testid="open-to-work">
      <span aria-hidden="true">●</span> Aberto a trabalho{pro.workRoles.length ? `: ${pro.workRoles.join(', ')}` : ''}
    </p>
  );
}

export const hasExperience = (pro: PublicProfile | null) => !!pro && (pro.experiences.length + pro.education.length + pro.certifications.length) > 0;
export const hasSkills = (pro: PublicProfile | null) => !!pro && pro.skills.length > 0;

/** Aba Experiência: experiências (atual primeiro), formação e certificações. Só o que a pessoa escolheu mostrar. */
export function ExperienceSection({ pro }: { pro: PublicProfile }) {
  return (
    <section aria-labelledby="pf-exp" className="space-y-5 p-4 sm:p-5" data-testid="profile-experience">
      <h2 id="pf-exp" className="sr-only">Experiência</h2>
      {pro.experiences.length > 0 && (
        <div>
          <h3 className="mb-2 text-lg text-stone-900">Experiência profissional</h3>
          <ol className="pro-timeline">
            {pro.experiences.map((e, i) => (
              <li key={i} data-testid="pro-exp">
                <p className="font-semibold text-stone-900">{e.role}</p>
                <p className="text-stone-700">{e.company}</p>
                <p className="text-sm text-stone-500">{periodText(e)}{e.current && <span className="ml-2 font-semibold text-oliva-800">Atual</span>}</p>
                {e.description && <p className="mt-1 whitespace-pre-line text-sm text-stone-700">{e.description}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {pro.education.length > 0 && (
        <div>
          <h3 className="mb-2 text-lg text-stone-900">Formação e cursos</h3>
          <ul className="space-y-2">
            {pro.education.map((e, i) => (
              <li key={i} data-testid="pro-edu">
                <p className="font-semibold text-stone-900">{e.course}</p>
                <p className="text-sm text-stone-600">{[e.school, e.status ? STATUS[e.status] ?? e.status : null, e.end].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {pro.certifications.length > 0 && (
        <div>
          <h3 className="mb-2 text-lg text-stone-900">Certificações</h3>
          <ul className="space-y-2">
            {pro.certifications.map((c, i) => (
              <li key={i} data-testid="pro-cert">
                <p className="font-semibold text-stone-900">{c.name}</p>
                <p className="text-sm text-stone-600">{[c.issuer, c.year].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Aba Habilidades. */
export function SkillsSection({ pro }: { pro: PublicProfile }) {
  return (
    <section aria-labelledby="pf-hab" className="p-4 sm:p-5" data-testid="profile-skills">
      <h2 id="pf-hab" className="sr-only">Habilidades</h2>
      <ul className="flex flex-wrap gap-2">
        {pro.skills.map((s) => <li key={s} className="soft-tag mod-trabalho" data-testid="pro-skill">{s}</li>)}
      </ul>
    </section>
  );
}
