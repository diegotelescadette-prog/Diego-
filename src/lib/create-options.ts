// Tudo o que dá para criar no Próximo (o + Criar e o campo "O que você quer compartilhar hoje?"). Módulo puro, testado em unidade.
import type { NAV_ICONS } from './nav.ts';

export interface CreateOption { key: string; href: string; title: string; text: string; icon: keyof typeof NAV_ICONS; mod: string; group: 'feed' | 'mais' }

/** Opções conforme a conta: quem tem perfil de prestador mostra trabalho e divulga o negócio direto no feed. */
export function createOptions(v: { isProvider: boolean }): CreateOption[] {
  return [
    { key: 'post', href: '/publicar?tipo=dia_a_dia', title: 'Publicar texto', text: 'Conte uma novidade ou como foi o seu dia', icon: 'file', mod: 'mod-comunidade', group: 'feed' },
    { key: 'foto', href: '/publicar?tipo=dia_a_dia&midia=foto', title: 'Publicar foto ou carrossel', text: 'Uma foto ou até 6, que passam de lado', icon: 'photo', mod: 'mod-comunidade', group: 'feed' },
    { key: 'video', href: '/publicar?tipo=dia_a_dia&midia=video', title: 'Publicar vídeo', text: 'Vídeo de até 60 segundos', icon: 'eye', mod: 'mod-comunidade', group: 'feed' },
    v.isProvider
      ? { key: 'trabalho', href: '/publicar?tipo=trabalho', title: 'Mostrar trabalho realizado', text: 'Fotos de um serviço que você fez (vale pontos)', icon: 'tool', mod: 'mod-servicos', group: 'feed' }
      : { key: 'trabalho', href: '/sou-prestador', title: 'Mostrar trabalho realizado', text: 'Ative seu perfil de prestador para mostrar o que você faz', icon: 'tool', mod: 'mod-servicos', group: 'feed' },
    { key: 'indicacao', href: '/publicar?tipo=pedido', title: 'Pedir indicação', text: 'Peça alguém de confiança para um serviço', icon: 'users', mod: 'mod-servicos', group: 'feed' },
    v.isProvider
      ? { key: 'negocio', href: '/publicar?tipo=divulgacao', title: 'Divulgar negócio', text: 'Conte o que você faz, onde atende e o preço, se quiser', icon: 'megaphone', mod: 'mod-servicos', group: 'feed' }
      : { key: 'negocio', href: '/minha-loja', title: 'Divulgar negócio', text: 'Monte sua loja e publique as novidades no feed', icon: 'megaphone', mod: 'mod-comercio', group: 'feed' },
    { key: 'produto', href: '/minha-loja/produto/novo', title: 'Publicar novidade da loja', text: 'Um produto novo, com fotos, que aparece no feed', icon: 'tag', mod: 'mod-comercio', group: 'feed' },
    { key: 'vaga', href: '/vagas/nova', title: 'Compartilhar oportunidade', text: 'Uma vaga de emprego, grátis e com currículos no app', icon: 'briefcase', mod: 'mod-trabalho', group: 'feed' },
    { key: 'momento', href: '/momentos/novo', title: 'Momento', text: 'Foto ou vídeo curto que some em 24 horas', icon: 'clock', mod: 'mod-comunidade', group: 'mais' },
    { key: 'encontro', href: '/encontros/novo', title: 'Marcar encontro', text: 'Reunião ou visita com local seguro e check-in', icon: 'calendar', mod: 'mod-encontros', group: 'mais' },
    { key: 'evento', href: '/eventos/novo', title: 'Criar evento', text: 'Palestra, curso ou oficina, com inscrição e certificado', icon: 'megaphone', mod: 'mod-eventos', group: 'mais' },
  ];
}
