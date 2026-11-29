// Comércio: textos e regras usados no servidor e no navegador.
import { formatPrice } from './booking-shared';

export const COMMERCE_CATEGORIES = [
  { key: 'comida', label: 'Comida e bebida' },
  { key: 'construcao', label: 'Material de construção' },
  { key: 'casa', label: 'Casa e decoração' },
  { key: 'moda', label: 'Roupas e acessórios' },
  { key: 'beleza', label: 'Beleza e cuidados' },
  { key: 'artesanato', label: 'Artesanato' },
  { key: 'eletronicos', label: 'Eletrônicos' },
  { key: 'usados', label: 'Usados em bom estado' },
  { key: 'outros', label: 'Outros' },
] as const;
export type CommerceCategory = (typeof COMMERCE_CATEGORIES)[number]['key'];
export const CATEGORY_LABEL = Object.fromEntries(COMMERCE_CATEGORIES.map((c) => [c.key, c.label])) as Record<CommerceCategory, string>;
export const isCategory = (v: unknown): v is CommerceCategory => COMMERCE_CATEGORIES.some((c) => c.key === v);

export const REPORT_REASONS = [
  { key: 'proibido', label: 'Produto proibido (remédio controlado, arma, animal silvestre, pirataria)' },
  { key: 'golpe', label: 'Parece golpe ou pede pagamento adiantado' },
  { key: 'falso', label: 'Anúncio falso ou enganoso' },
  { key: 'ofensivo', label: 'Conteúdo ofensivo' },
  { key: 'outro', label: 'Outro motivo' },
] as const;

/** Preço do anúncio: valor ou "A combinar". */
export const priceText = (cents: number | null) => (cents === null ? 'A combinar' : formatPrice(cents));

/** "12,50" ou "1.200" em centavos; vazio = a combinar. Devolve undefined quando o texto não é um valor. */
export function parsePrice(raw: string): number | null | undefined {
  const t = raw.trim().replace(/^R\$\s*/i, '');
  if (!t) return null;
  if (!/^\d{1,3}(\.?\d{3})*(,\d{1,2})?$/.test(t)) return undefined;
  const cents = Math.round(Number(t.replace(/\./g, '').replace(',', '.')) * 100);
  return cents >= 1 && cents <= 100_000_000 ? cents : undefined;
}

export const deliveryText = (delivery: boolean, pickup: boolean) =>
  delivery && pickup ? 'Entrega e retirada' : delivery ? 'Entrega' : 'Retirada no local';

/** Mensagem do banco (gatilhos e funções) para o texto mostrado à pessoa. */
export function commerceError(message: string | undefined): string {
  const m = message ?? '';
  if (/não permitido no Comércio|Sua loja|Limite de|anúncios ativos|Até 6 fotos/.test(m)) return m.replace(/^.*?ERROR:\s*/, '');
  if (m.includes('own_product')) return 'Este anúncio é seu.';
  if (m.includes('unavailable')) return 'Este produto não está disponível agora.';
  if (m.includes('too_many')) return 'Você já mostrou interesse em muitos produtos hoje. Tente amanhã.';
  if (m.includes('duplicate key') && m.includes('slug')) return 'Já existe uma loja com esse endereço. Mude um pouco o nome.';
  if (m.includes('not_allowed') || m.includes('row-level security')) return 'Você não tem permissão para isso.';
  return 'Não deu para salvar agora. Tente de novo.';
}
