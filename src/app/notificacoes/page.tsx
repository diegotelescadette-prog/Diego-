import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getUser } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { REACTIONS, isReaction } from '@/lib/posts-shared';

export const metadata: Metadata = { title: 'Notificações' };
export const dynamic = 'force-dynamic';

const fmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Campo_Grande' });

type Row = { id: number; kind: 'reacao' | 'comentario' | 'resposta' | 'seguiu' | 'marcado' | 'avaliacao' | 'interesse' | 'interesse_aceito' | 'conexao' | 'conexao_aceita' | 'encontro' | 'evento' | 'indicacao' | 'versiculo' | 'erro_app' | 'nivel' | 'mostrar_trabalho' | 'curtida_comentario' | 'compartilhou' | 'reacao_momento' | 'recomendacao' | 'avaliacao_loja' | 'bairro_semana'; actor_id: string | null; post_id: string | null; data: Record<string, string>; read_at: string | null; created_at: string };

const uuid = (v: string | undefined) => /^[0-9a-f-]{36}$/.test(v ?? '');

function line(n: Row, actor: string, me: string): { text: string; href: string } {
  const post = n.post_id ? `/comunidade/${n.post_id}` : '/notificacoes';
  switch (n.kind) {
    case 'reacao': return { text: `${actor} reagiu com “${isReaction(n.data.reacao) ? REACTIONS.find((r) => r.key === n.data.reacao)!.label : 'Valeu'}” à sua publicação.`, href: post };
    case 'comentario': return { text: `${actor} comentou na sua publicação.`, href: `${post}#comentarios` };
    case 'reacao_momento': return { text: `${actor} reagiu com “${isReaction(n.data.reacao) ? REACTIONS.find((r) => r.key === n.data.reacao)!.label : 'Valeu'}” ao seu momento.`, href: `/momentos/${me}` };
    case 'curtida_comentario': return { text: `${actor} curtiu seu comentário.`, href: `${post}#comentarios` };
    case 'compartilhou': return { text: `${actor} compartilhou sua publicação.`, href: uuid(n.data.share) ? `/comunidade/${n.data.share}` : post };
    case 'resposta': return { text: `${actor} respondeu ao seu comentário.`, href: `${post}#comentarios` };
    case 'seguiu': return { text: `${actor} começou a seguir você.`, href: '/painel' };
    case 'marcado': return { text: `${actor} marcou você num trabalho. Confirme e avalie o serviço.`, href: /^[0-9a-f]{32}$/.test(n.data.token ?? '') ? `/avaliar/${n.data.token}` : post };
    case 'avaliacao': return { text: `${actor} avaliou seu trabalho com ${n.data.nota ?? '?'} de 5.`, href: post };
    case 'conexao': return { text: `${actor} quer se conectar com você.`, href: '/conexoes' };
    case 'conexao_aceita': return { text: `${actor} aceitou sua conexão.`, href: n.actor_id ? `/pessoa/${n.actor_id}` : '/conexoes' };
    case 'interesse': return { text: `${actor} tem interesse em “${n.data.titulo ?? 'seu produto'}”. Aceite para trocarem contato.`, href: uuid(n.data.produto) ? `/minha-loja/produto/${n.data.produto}#interessados` : '/minha-loja' };
    case 'encontro': {
      const href = uuid(n.data.meeting) ? `/encontros/${n.data.meeting}` : '/agenda';
      const t = `“${n.data.title ?? 'Encontro'}”`;
      const when = n.data.when ? ` (${n.data.when})` : '';
      const text = {
        convite: `${actor} convidou você para ${t}${when}. Confirme ou avise que não pode.`,
        aceito: `${actor} confirmou ${t}${when}.`,
        recusado: `${actor} não pode ir a ${t}. Vocês podem combinar outro horário.`,
        remarcado: `${actor} propôs um novo horário para ${t}${when}${n.data.reason ? `: ${n.data.reason}` : ''}.`,
        cancelado: `${actor} cancelou ${t}${n.data.reason ? `. Motivo: ${n.data.reason}` : ''}.`,
        chegou: `${actor} fez check-in em ${t}.`,
        lembrete_24h: `Lembrete: amanhã você tem ${t}${when}.`,
        lembrete_1h: `Lembrete: daqui a pouco você tem ${t}${when}. Faça o check-in quando chegar.`,
      }[n.data.event ?? ''] ?? `Novidade em ${t}.`;
      return { text, href };
    }
    case 'nivel': return { text: `Você subiu para o nível ${n.data.nivel ?? ''}, com ${n.data.pontos ?? ''} pontos. Continue mostrando seu trabalho.`, href: '/painel#pontos' };
    case 'mostrar_trabalho': return { text: 'Pedido concluído! Mostre o trabalho com fotos e marque o cliente: vale até 50 pontos.', href: `/publicar?tipo=trabalho${n.data.pedido ? `&pedido=${n.data.pedido}` : ''}` };
    case 'erro_app': return { text: `${String(n.data.voltou) === 'true' ? 'Um erro voltou a acontecer' : 'Erro novo no app'}${n.data.origem === 'navegador' ? ' (na tela de alguém)' : ''}: ${n.data.mensagem ?? ''}`, href: '/admin?aba=erros' };
    case 'versiculo': return { text: `Versículo do dia: ${n.data.ref ?? 'abra para ler'}.`, href: '/#versiculo' };
    case 'bairro_semana': {
      const parts = [
        Number(n.data.posts) ? `${n.data.posts} ${Number(n.data.posts) === 1 ? 'publicação' : 'publicações'}` : '',
        Number(n.data.pros) ? `${n.data.pros} ${Number(n.data.pros) === 1 ? 'profissional novo' : 'profissionais novos'}` : '',
        Number(n.data.shops) ? `${n.data.shops} ${Number(n.data.shops) === 1 ? 'loja nova' : 'lojas novas'}` : '',
        Number(n.data.events) ? `${n.data.events} ${Number(n.data.events) === 1 ? 'evento' : 'eventos'}` : '',
      ].filter(Boolean);
      return { text: `Novidades no ${n.data.hood ?? 'seu bairro'} esta semana: ${parts.join(', ')}.`, href: '/?aba=meu-bairro' };
    }
    case 'avaliacao_loja': return { text: `${actor} avaliou a sua loja.`, href: n.data.slug ? `/comercio/loja/${n.data.slug}?aba=avaliacoes` : '/minha-loja' };
    case 'recomendacao': return { text: `${actor} escreveu uma recomendação sobre você.`, href: `/pessoa/${me}?aba=recomendacoes` };
    case 'indicacao': return { text: `${actor} indicou você para quem procura seus serviços.`, href: '/painel' };
    case 'evento': {
      const href = uuid(n.data.event_id) ? `/eventos/${n.data.event_id}` : '/eventos';
      const t = `“${n.data.title ?? 'Evento'}”`;
      const text = {
        aprovado: `A equipe aprovou ${t}. Ele já está no ar.`,
        recusado: `${t} precisa de um ajuste antes de ir ao ar${n.data.note ? `: ${n.data.note}` : '.'}`,
        cancelado: `${t} foi cancelado${n.data.reason ? `. Motivo: ${n.data.reason}` : '.'}`,
        lembrete: `Lembrete: ${t} é amanhã ou daqui a pouco${n.data.when ? ` (${n.data.when})` : ''}. Seu ingresso está no evento.`,
      }[n.data.event ?? ''] ?? `Novidade em ${t}.`;
      return { text, href };
    }
    case 'interesse_aceito': return { text: `${actor} aceitou seu interesse em “${n.data.titulo ?? 'um produto'}”. O contato já aparece no anúncio.`, href: uuid(n.data.produto) ? `/comercio/produto/${n.data.produto}` : '/comercio' };
  }
}

/** Notificações: reações, comentários, respostas, novos seguidores, marcações em trabalhos, avaliações e interesse em produtos da loja. Ao abrir, ficam como lidas (o destaque vale para esta visita). */
export default async function Notificacoes() {
  const user = await getUser();
  if (!user) redirect('/entrar?next=/notificacoes');
  const sb = await createClient();
  const { data } = await sb.from('notifications').select('id, kind, actor_id, post_id, data, read_at, created_at')
    .eq('user_id', user.id).order('created_at', { ascending: false }).limit(50);
  const rows = (data ?? []) as Row[];
  const names = new Map<string, string>();
  await Promise.all([...new Set(rows.map((r) => r.actor_id).filter(Boolean))].map(async (id) => {
    const { data: n } = await sb.rpc('public_name', { p_user: id });
    if (n) names.set(id as string, String(n));
  }));
  if (rows.some((r) => !r.read_at)) await sb.rpc('mark_notifications_read');

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-3xl text-stone-900">Notificações</h1>
      {rows.length > 0 ? (
        <ul className="card divide-y divide-line p-2" data-testid="notifications">
          {rows.map((n) => {
            const t = line(n, (n.actor_id && names.get(n.actor_id)) || 'Alguém', user.id);
            return (
              <li key={n.id}>
                <Link href={t.href} className={`flex items-start gap-3 rounded-xl px-3 py-3 hover:bg-paper${n.read_at ? '' : ' notif-unread'}`} data-testid="notification">
                  {!n.read_at && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-coral" aria-label="Nova" />}
                  <span className="min-w-0 flex-1"><span className="block text-stone-900">{t.text}</span><span className="text-sm text-stone-600">{fmt.format(new Date(n.created_at))}</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <section className="card p-5 text-stone-700" data-testid="notifications-empty">
          <p>Quando alguém reagir, comentar ou seguir você, aparece aqui.</p>
          <Link href="/comunidade" className="btn-outline mt-3 min-h-11">Ver a comunidade</Link>
        </section>
      )}
    </div>
  );
}
