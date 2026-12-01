import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 3, entrega 8: confirmar habilidades e recomendações escritas.
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const old = (id: string) => admin.from('member_accounts').update({ created_at: new Date(Date.now() - 30 * 864e5).toISOString() }).eq('user_id', id);
type Rec = { id: string; author_id: string; status: string; body: string };
const recs = async (c: Client, id: string) => ((await c.rpc('profile_recommendations', { p_user: id })).data ?? []) as Rec[];

test('habilidades: só conexões confirmam, uma vez, e só o que a pessoa mostra', async () => {
  const joana = await signIn('candidata');
  const conexao = await signIn('contratante');
  const leitor = await signIn('leitor');
  const joanaId = await uid(joana);
  await admin.from('skill_endorsements').delete().eq('user_id', joanaId);
  assert.equal((await conexao.rpc('endorse_skill', { p_user: joanaId, p_skill: 'Pacote Office' })).error, null);
  assert.equal((await conexao.rpc('endorse_skill', { p_user: joanaId, p_skill: 'Pacote Office' })).error, null, 'repetir não duplica');
  assert.ok((await leitor.rpc('endorse_skill', { p_user: joanaId, p_skill: 'Pacote Office' })).error, 'quem não é conexão não confirma');
  assert.ok((await conexao.rpc('endorse_skill', { p_user: joanaId, p_skill: 'Mergulho' })).error, 'habilidade que ela não tem');
  assert.ok((await joana.rpc('endorse_skill', { p_user: joanaId, p_skill: 'Pacote Office' })).error, 'não confirma a si mesma');
  type S = { skill: string; total: number; mine: boolean; names: string[] };
  const seen = ((await leitor.rpc('skill_endorsement_counts', { p_user: joanaId })).data ?? []) as S[];
  assert.deepEqual(seen.map((s) => s.skill), ['Pacote Office', 'Atendimento ao público', 'Organização'], 'na ordem do currículo');
  assert.equal(Number(seen[0].total), 1);
  assert.equal(((await conexao.rpc('skill_endorsement_counts', { p_user: joanaId })).data as S[])[0].mine, true);
  // desligar as habilidades no perfil esconde tudo
  await admin.from('public_profiles').update({ show_skills: false }).eq('user_id', joanaId);
  assert.equal(((await leitor.rpc('skill_endorsement_counts', { p_user: joanaId })).data as S[]).length, 0);
  await admin.from('public_profiles').update({ show_skills: true }).eq('user_id', joanaId);
  assert.equal((await conexao.rpc('endorse_skill', { p_user: joanaId, p_skill: 'Pacote Office', p_on: false })).error, null);
  assert.equal((await admin.from('skill_endorsements').select('skill').eq('user_id', joanaId).eq('skill', 'Pacote Office')).data!.length, 0);
  assert.ok((await anon().rpc('skill_endorsement_counts', { p_user: joanaId })).error);
});

test('recomendações: conexão ou cliente com conta antiga escreve; identificada; dona oculta; 3 denúncias põem em análise', async () => {
  const joana = await signIn('candidata');
  const conexao = await signIn('contratante');
  const leitor = await signIn('leitor');
  const [joanaId, conexaoId, leitorId] = [await uid(joana), await uid(conexao), await uid(leitor)];
  await admin.from('member_recommendations').delete().eq('user_id', joanaId);
  await admin.from('member_accounts').update({ created_at: new Date().toISOString() }).eq('user_id', conexaoId);
  const texto = 'Trabalhamos juntas dois anos. Muito pontual e cuidadosa com os clientes.';
  try {
    // conta nova (menos de 7 dias) não escreve
    assert.deepEqual((await conexao.rpc('recommendation_relations', { p_user: joanaId })).data, []);
    assert.ok((await conexao.rpc('write_recommendation', { p_user: joanaId, p_relation: 'colega', p_body: texto })).error);
    await old(conexaoId); await old(leitorId);
    assert.deepEqual((await conexao.rpc('recommendation_relations', { p_user: joanaId })).data, ['colega', 'conexao']);
    // quem não é conexão nem cliente não escreve; cliente só com pedido concluído
    assert.deepEqual((await leitor.rpc('recommendation_relations', { p_user: joanaId })).data, []);
    assert.ok((await leitor.rpc('write_recommendation', { p_user: joanaId, p_relation: 'conexao', p_body: texto })).error);
    assert.ok((await conexao.rpc('write_recommendation', { p_user: joanaId, p_relation: 'cliente', p_body: texto })).error, 'não foi cliente');
    // texto curto e tabela fechada
    assert.ok((await conexao.rpc('write_recommendation', { p_user: joanaId, p_relation: 'colega', p_body: 'Muito boa' })).error);
    assert.ok((await conexao.from('member_recommendations').insert({ author_id: conexaoId, user_id: joanaId, relation: 'colega', body: texto })).error);
    const { data: id, error } = await conexao.rpc('write_recommendation', { p_user: joanaId, p_relation: 'colega', p_body: `  ${texto}  ` });
    assert.equal(error, null, error?.message);
    // editar não duplica; aparece para todos, com nome de quem escreveu; notificação "recomendacao"
    assert.equal((await conexao.rpc('write_recommendation', { p_user: joanaId, p_relation: 'conexao', p_body: `${texto} Recomendo.` })).data, id);
    const forLeitor = await recs(leitor, joanaId);
    assert.equal(forLeitor.length, 1);
    assert.equal(forLeitor[0].author_id, conexaoId);
    assert.ok(forLeitor[0].body.endsWith('Recomendo.'));
    assert.equal((await admin.from('notifications').select('id').eq('user_id', joanaId).eq('kind', 'recomendacao')).data!.length, 1);
    // a dona oculta: some para quem visita, ela ainda vê; outra pessoa não consegue ocultar
    assert.equal((await leitor.rpc('set_recommendation_hidden', { p_id: id, p_hidden: true })).error, null);
    assert.equal((await recs(leitor, joanaId)).length, 1, 'leitor não oculta');
    await joana.rpc('set_recommendation_hidden', { p_id: id, p_hidden: true });
    assert.equal((await recs(leitor, joanaId)).length, 0);
    assert.equal((await recs(joana, joanaId))[0].status, 'oculta');
    await joana.rpc('set_recommendation_hidden', { p_id: id, p_hidden: false });
    // denúncias: quem escreveu não denuncia a própria; 3 denúncias deixam em análise (fora do ar)
    assert.ok((await conexao.rpc('report_recommendation', { p_id: id, p_reason: 'falsa' })).error);
    assert.equal((await leitor.rpc('report_recommendation', { p_id: id, p_reason: 'falsa' })).error, null);
    assert.equal((await joana.rpc('report_recommendation', { p_id: id, p_reason: 'spam' })).error, null);
    assert.equal((await recs(leitor, joanaId)).length, 1, 'ainda no ar com 2');
    const outra = await signIn('empresa');
    assert.equal((await outra.rpc('report_recommendation', { p_id: id, p_reason: 'ofensiva' })).error, null);
    assert.equal((await recs(leitor, joanaId)).length, 0, 'em análise com 3');
    // equipe: só admin vê a fila e decide
    assert.equal(((await leitor.rpc('admin_recommendation_reports')).data ?? []).length, 0);
    assert.ok((await leitor.rpc('admin_recommendation_action', { p_id: id, p_op: 'manter' })).error);
    // bloqueio esconde a recomendação de quem escreveu
    await admin.from('member_recommendations').update({ status: 'visivel' }).eq('id', id);
    await admin.from('user_blocks').insert({ blocker_id: leitorId, blocked_id: conexaoId });
    assert.equal((await recs(leitor, joanaId)).length, 0);
    await admin.from('user_blocks').delete().eq('blocker_id', leitorId).eq('blocked_id', conexaoId);
    // apagar a própria
    assert.equal((await conexao.rpc('delete_my_recommendation', { p_user: joanaId })).error, null);
    assert.equal((await recs(leitor, joanaId)).length, 0);
    assert.ok((await anon().rpc('profile_recommendations', { p_user: joanaId })).error);
  } finally {
    await admin.from('member_recommendations').delete().eq('user_id', joanaId);
    await admin.from('notifications').delete().eq('user_id', joanaId).eq('kind', 'recomendacao');
  }
});
