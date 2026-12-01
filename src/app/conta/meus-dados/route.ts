import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { hitLimit } from '@/lib/rate-limit';
import { APP_NAME } from '@/config/brand';

export const dynamic = 'force-dynamic';

/** De onde vêm os dados de cada pessoa: [nome na planilha, tabela, coluna com o id da pessoa]. */
const SOURCES: [string, string, string][] = [
  ['cadastro', 'member_accounts', 'user_id'],
  ['nome_publico', 'member_names', 'user_id'],
  ['perfil_profissional', 'provider_profiles', 'id'],
  ['perfil_profissional_privado', 'provider_private', 'provider_id'],
  ['servicos_oferecidos', 'provider_services', 'provider_id'],
  ['bairros_atendidos', 'provider_areas', 'provider_id'],
  ['fotos_de_trabalhos', 'provider_work_photos', 'provider_id'],
  ['verificacao', 'provider_verification', 'provider_id'],
  ['referencias', 'provider_references', 'provider_id'],
  ['canal_oficial', 'provider_official_channel', 'provider_id'],
  ['publicacoes', 'posts', 'author_id'],
  ['comentarios', 'post_comments', 'author_id'],
  ['reacoes', 'post_reactions', 'user_id'],
  ['publicacoes_salvas', 'post_saves', 'user_id'],
  ['momentos', 'stories', 'author_id'],
  ['prestadores_salvos', 'favorites', 'user_id'],
  ['quem_eu_sigo', 'provider_follows', 'follower_id'],
  ['indicacoes_que_fiz', 'recommendations', 'recommender_id'],
  ['conexoes_que_pedi', 'connections', 'requester_id'],
  ['conexoes_que_recebi', 'connections', 'addressee_id'],
  ['bloqueios', 'user_blocks', 'blocker_id'],
  ['comunidades', 'community_members', 'user_id'],
  ['conversas', 'conversation_members', 'user_id'],
  ['mensagens_que_enviei', 'messages', 'sender_id'],
  ['pedidos_como_cliente', 'bookings', 'client_id'],
  ['pedidos_como_prestador', 'bookings', 'provider_id'],
  ['avaliacoes_que_fiz', 'booking_reviews', 'client_id'],
  ['marcacoes_como_cliente', 'post_client_tags', 'client_id'],
  ['curriculo', 'resumes', 'user_id'],
  ['perfil_de_talento', 'talent_profiles', 'user_id'],
  ['candidaturas', 'job_applications', 'applicant_id'],
  ['vagas_que_publiquei', 'jobs', 'poster_id'],
  ['verificacao_de_empregador', 'employer_verifications', 'user_id'],
  ['entrevistas', 'interviews', 'candidate_id'],
  ['loja', 'shops', 'owner_id'],
  ['lojas_que_sigo', 'shop_follows', 'user_id'],
  ['avaliacoes_de_lojas', 'shop_reviews', 'author_id'],
  ['votos_em_enquetes', 'post_poll_votes', 'user_id'],
  ['ocultos_do_feed', 'feed_hides', 'user_id'],
  ['sugestoes_dispensadas', 'suggestion_dismissals', 'user_id'],
  ['perfis_que_visitei', 'profile_visits', 'visitor_id'],
  ['dias_de_uso', 'activity_days', 'user_id'],
  ['interesse_em_produtos', 'product_interests', 'buyer_id'],
  ['encontros_que_organizei', 'meetings', 'organizer_id'],
  ['encontros_como_convidado', 'meetings', 'guest_id'],
  ['eventos_que_organizei', 'events', 'organizer_id'],
  ['inscricoes_em_eventos', 'event_registrations', 'user_id'],
  ['sugestoes_de_servico', 'service_suggestions', 'user_id'],
  ['denuncias_que_fiz', 'reports', 'reporter_id'],
  ['avisos', 'notifications', 'user_id'],
  ['preferencias_de_avisos', 'notification_prefs', 'user_id'],
];
// Chaves técnicas e dados cifrados não saem no arquivo (não servem para a pessoa e poderiam ser mal usados).
const HIDDEN = /cpf_ciphertext|token|p256dh|^auth$|secret|hash/i;

const strip = (rows: Record<string, unknown>[]) =>
  rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !HIDDEN.test(k))));

/** "Baixar meus dados" (LGPD, art. 18): tudo o que o app guarda sobre a própria conta, num arquivo JSON. */
export async function GET() {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return NextResponse.json({ error: 'Entre para baixar seus dados' }, { status: 401 });
  if (!(await hitLimit('meus-dados', user.id, 5, 3600))) return NextResponse.json({ error: 'Muitos downloads. Tente de novo em uma hora.' }, { status: 429 });
  const db = createAdminClient();
  const out: Record<string, unknown> = {
    app: APP_NAME,
    gerado_em: new Date().toISOString(),
    conta: { id: user.id, email: user.email, criada_em: user.created_at, ultimo_acesso: user.last_sign_in_at ?? null },
  };
  const results = await Promise.all(SOURCES.map(async ([label, table, col]) => {
    const { data, error } = await db.from(table).select('*').eq(col, user.id).limit(5000);
    return [label, error ? { erro: 'não foi possível ler esta parte' } : strip((data ?? []) as Record<string, unknown>[])] as const;
  }));
  for (const [label, rows] of results) if (!Array.isArray(rows) || rows.length) out[label] = rows;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande' }).format(new Date());
  return new NextResponse(JSON.stringify(out, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="meus-dados-${day}.json"`,
      'cache-control': 'no-store',
    },
  });
}
