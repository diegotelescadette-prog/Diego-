'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Glyph } from './CategoryIcon';
import { NAV_ICONS } from '@/lib/nav';
import { SKY } from '@/lib/sky';

type Step = { key: string; icon: keyof typeof NAV_ICONS; tone: string; title: string; text: string; points: string[]; photo: keyof typeof SKY };

/**
 * Tour de boas-vindas (2026-12-08): passos curtos que mostram as áreas do app logo depois do primeiro cadastro.
 * Cada passo tem uma foto de Campo Grande no topo. Dá para pular a qualquer momento e rever depois em Minha conta.
 */
const STEPS: Step[] = [
  { key: 'inicio', icon: 'heart', tone: 'mod-comunidade', photo: 'manha', title: 'Bem-vindo ao Ágape',
    text: 'A rede de gente de confiança de Campo Grande: vizinhos, profissionais, vagas e o comércio do bairro, num lugar só.',
    points: ['Tudo é gratuito', 'Quem oferece serviço passa por verificação'] },
  { key: 'feed', icon: 'home', tone: 'mod-comunidade', photo: 'tarde', title: 'Início: o que acontece na cidade',
    text: 'Publicações de quem você segue e do seu bairro. Toque em Valeu, comente, salve ou chame no WhatsApp.',
    points: ['Abas Para você, Seguindo, Recentes e Meu bairro', 'Botão Filtros para escolher tipo, categoria e bairro'] },
  { key: 'trabalho', icon: 'briefcase', tone: 'mod-trabalho', photo: 'manha', title: 'Trabalho: vagas e currículo',
    text: 'Veja as vagas de Campo Grande e deixe seu currículo pronto. Empresas anunciam vagas de graça.',
    points: ['Ninguém paga para conseguir emprego aqui', 'Botões Vagas e Meu currículo ficam sempre no topo'] },
  { key: 'servicos', icon: 'search', tone: 'mod-servicos', photo: 'tarde', title: 'Serviços: profissionais verificados',
    text: 'Encontre eletricista, diarista, encanador e muito mais. Em "Para hoje" aparece quem atende hoje.',
    points: ['Você combina o serviço e o pagamento direto com o profissional', 'Depois, avalie para ajudar os vizinhos'] },
  { key: 'criar', icon: 'plus', tone: 'mod-trabalho', photo: 'noite', title: 'Criar: compartilhe com a cidade',
    text: 'No botão + você mostra um trabalho, pede uma indicação, publica um Momento ou anuncia uma vaga.',
    points: ['Momentos somem depois de 24 horas', 'Pedido de indicação chega a quem pode ajudar'] },
  { key: 'rede', icon: 'compass', tone: 'mod-comercio', photo: 'noite', title: 'Rede e Descobrir',
    text: 'Conecte-se com quem você conhece, entre em comunidades e descubra lojas, eventos e novidades do seu bairro.',
    points: ['Mensagens ficam no ícone de conversa, no topo', 'Notificações ficam no sino'] },
  { key: 'seguranca', icon: 'shield', tone: 'mod-servicos', photo: 'manha', title: 'Sua segurança em primeiro lugar',
    text: 'Veja os selos de verificação no perfil, prefira um lugar público no primeiro encontro e denuncie o que não estiver certo.',
    points: ['Toque nos três pontinhos de uma publicação para denunciar ou ocultar', 'Seus dados ficam em Minha conta'] },
];

export function Tour({ finishHref, finishLabel = 'Começar' }: { finishHref: string; finishLabel?: string }) {
  const [i, setI] = useState(0);
  const step = STEPS[i];
  const last = i === STEPS.length - 1;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  // Ao trocar de passo, o foco vai para o título (leitores de tela anunciam o passo novo).
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    titleRef.current?.focus();
  }, [i]);
  const sky = SKY[step.photo];

  return (
    <section className="tour" aria-label="Conheça o Ágape" data-testid="tour">
      <div className="tour-photo">
        <Image src={sky.src} alt="" fill sizes="(min-width: 640px) 560px, 100vw" style={{ objectFit: 'cover', objectPosition: sky.pos }} priority={i === 0} />
        <span className={`tour-ic ${step.tone}`} aria-hidden="true"><Glyph d={NAV_ICONS[step.icon]} size={30} /></span>
        <Link href={finishHref} className="tour-skip" data-testid="tour-pular">Pular</Link>
      </div>
      <div className="tour-body">
        <p className="text-sm font-semibold text-stone-500" data-testid="tour-passo">Passo {i + 1} de {STEPS.length}</p>
        <h2 ref={titleRef} tabIndex={-1} className="mt-1 text-2xl font-extrabold text-stone-900 outline-none" data-testid="tour-titulo">{step.title}</h2>
        <p className="mt-2 text-[17px] text-stone-700">{step.text}</p>
        <ul className="mt-3 space-y-1.5">
          {step.points.map((p) => (
            <li key={p} className="flex gap-2 text-stone-800"><span aria-hidden="true" className="font-bold text-brand-700">✓</span>{p}</li>
          ))}
        </ul>
        <div className="tour-dots" aria-hidden="true">
          {STEPS.map((s, n) => <span key={s.key} className={n === i ? 'on' : ''} />)}
        </div>
        <div className="mt-4 flex gap-2">
          {i > 0 && <button type="button" className="btn-outline min-h-12 flex-1 px-4" onClick={() => setI(i - 1)} data-testid="tour-voltar">Voltar</button>}
          {last
            ? <Link href={finishHref} className="btn-primary min-h-12 flex-[2] px-4 text-center" data-testid="tour-fim">{finishLabel}</Link>
            : <button type="button" className="btn-primary min-h-12 flex-[2] px-4" onClick={() => setI(i + 1)} data-testid="tour-proximo">Próximo</button>}
        </div>
        <p className="mt-3 text-center text-xs text-stone-500"><a href={sky.href} target="_blank" rel="noopener noreferrer" className="underline">Foto: {sky.credit}</a></p>
      </div>
    </section>
  );
}
