// Pontos do prestador: regras e níveis, usados no servidor e no navegador. O cálculo fica no banco (points_breakdown).
export const POINT_RULES: { rule: string; label: string; value: string }[] = [
  { rule: 'publicacoes', label: 'Publicação mostrando um trabalho (com foto ou vídeo)', value: '10 pontos, até 2 por dia' },
  { rule: 'cliente_confirmou', label: 'Cliente marcado confirma o trabalho', value: '30 pontos, mais 10 com nota 5' },
  { rule: 'pedidos', label: 'Pedido concluído pelo Próximo', value: '20 pontos' },
  { rule: 'avaliacoes', label: 'Avaliação de pedido com nota 4 ou 5', value: '10 pontos' },
  { rule: 'indicacoes', label: 'Indicação recebida', value: '15 pontos' },
  { rule: 'reacoes', label: 'Reação de outra pessoa nas suas publicações de trabalho', value: '1 ponto, até 10 por publicação' },
  { rule: 'verificacao', label: 'Verificação aprovada', value: '50 pontos, uma vez' },
  { rule: 'denuncias', label: 'Denúncia confirmada pela moderação', value: 'menos 50 pontos' },
];
export const ruleLabel = (rule: string) => POINT_RULES.find((r) => r.rule === rule)?.label ?? rule;

export const LEVELS = [
  { name: 'Iniciante', min: 0 },
  { name: 'Ativo', min: 100 },
  { name: 'Destaque', min: 300 },
  { name: 'Referência', min: 700 },
] as const;

export function levelOf(points: number) {
  const i = LEVELS.reduce((acc, l, idx) => (points >= l.min ? idx : acc), 0);
  const next = LEVELS[i + 1] ?? null;
  return { name: LEVELS[i].name, next: next ? { name: next.name, missing: next.min - points } : null };
}

export const pointsText = (n: number) => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'ponto' : 'pontos'}`;
