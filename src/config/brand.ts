// Nome e cidade do piloto em um único lugar — fácil de trocar.
export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'Próximo';
export const PILOT_CITY_SLUG = 'campo-grande-ms';
export const PILOT_CITY_LABEL = 'Campo Grande–MS';
export const PILOT_TAGLINE = 'Gente de confiança, perto de você. Serviços, vagas, comércio e comunidade em Campo Grande.';
// Atalho do fluxo urgente (bairro opcional).
export const URGENT_TAGLINE = 'Escolha o serviço e chame no WhatsApp quem pode atender hoje. Sem cadastro.';
// Contato da operação (página de privacidade), definido na variável de ambiente NEXT_PUBLIC_CONTACT_EMAIL da Vercel.
export const CONTACT_EMAIL = (process.env.NEXT_PUBLIC_CONTACT_EMAIL || '').trim();
