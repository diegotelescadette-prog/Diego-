import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn, viewer } from './helpers.ts';

const reseed = () => execSync('npm run -s seed:demo', { stdio: 'ignore' });
before(reseed);
after(reseed);

const uid = async (c: Awaited<ReturnType<typeof signIn>>) => (await c.auth.getUser()).data.user!.id;

test('conectar: pedido, aceite, contagem e cartão público sem telefone', async () => {
  const leitor = await viewer();
  const empresa = await signIn('empresa');
  const lId = await uid(leitor); const eId = await uid(empresa);
  assert.equal((await leitor.rpc('connection_state', { p_user: eId })).data, 'nenhuma');
  assert.equal((await leitor.rpc('connect_request', { p_user: eId })).data, 'enviada');
  assert.equal((await leitor.rpc('connect_request', { p_user: eId })).data, 'enviada', 'repetir não duplica');
  assert.equal((await empresa.rpc('connection_state', { p_user: lId })).data, 'recebida');
  const { data: n } = await empresa.from('notifications').select('kind').eq('kind', 'conexao');
  assert.equal(n!.length, 1);
  // ninguém mais vê a conexão
  const cliente = await signIn('cliente');
  assert.equal((await cliente.from('connections').select('requester_id').eq('requester_id', lId)).data!.length, 0);
  assert.ok((await leitor.from('connections').update({ status: 'aceita' }).eq('addressee_id', eId)).error
    || (await admin.from('connections').select('status').eq('requester_id', lId).eq('addressee_id', eId).single()).data!.status === 'pendente');
  // quem recebeu aceita
  assert.equal((await empresa.rpc('answer_connection', { p_user: lId, p_accept: true })).data, 'conectados');
  assert.equal((await leitor.rpc('connection_state', { p_user: eId })).data, 'conectados');
  const card = (await cliente.rpc('member_card', { p_user: eId })).data as Record<string, unknown>;
  assert.equal(card.connections, 1);
  assert.equal(card.state, 'nenhuma');
  // o id (UUID) pode ter, por acaso, uma sequência longa de dígitos: fica fora da busca pelo telefone
  assert.ok(!JSON.stringify({ ...card, id: null }).match(/\d{10,11}/), 'nunca o telefone');
  assert.ok(!('full_name' in card));
  assert.ok((await anon().rpc('member_card', { p_user: eId })).error);
  // pedido cruzado vira conexão na hora
  assert.equal((await cliente.rpc('connect_request', { p_user: lId })).data, 'enviada');
  assert.equal((await leitor.rpc('connect_request', { p_user: await uid(cliente) })).data, 'conectados');
  await leitor.rpc('remove_connection', { p_user: await uid(cliente) });
  assert.equal((await leitor.rpc('connection_state', { p_user: await uid(cliente) })).data, 'nenhuma');
});

test('mensagens: só com ligação no app, alerta de Pix, filtro de ofensas, só os dois leem', async () => {
  const cliente = await signIn('cliente');
  const carlos = await signIn('prestador-carlos');
  const empresa = await signIn('empresa');
  const leitor = await viewer();
  const cId = await uid(cliente); const kId = await uid(carlos); const eId = await uid(empresa);

  // a conversa da demonstração aparece na caixa de entrada com 1 não lida
  const inbox = (await cliente.rpc('inbox')).data as { conversation_id: string; other_name: string; unread: number }[];
  assert.equal(inbox.length, 1);
  assert.match(inbox[0].other_name, /Carlos/);
  assert.equal(Number(inbox[0].unread), 1);
  assert.equal(Number((await cliente.rpc('unread_messages')).data), 1);
  const conv = inbox[0].conversation_id;
  assert.equal((await cliente.rpc('start_conversation', { p_user: kId })).data, conv, 'reaproveita a conversa');

  // sem ligação (não conectados, sem pedido nem interesse) não abre conversa com conta comum
  assert.match((await empresa.rpc('start_conversation', { p_user: cId })).error?.message ?? '', /not_allowed/);
  // prestador publicado pode receber mensagem de qualquer conta
  assert.equal((await empresa.rpc('can_message', { p_user: kId })).data, true);

  // ofensas barradas; Pix gera alerta
  assert.match((await cliente.rpc('send_message', { p_conv: conv, p_body: 'seu idiota' })).error?.message ?? '', /blocked_word/);
  assert.equal((await cliente.rpc('send_message', { p_conv: conv, p_body: '   ' })).error?.message.includes('empty'), true);
  const { error: e1 } = await carlos.rpc('send_message', { p_conv: conv, p_body: 'Para garantir o horário, faz um Pix de sinal de R$ 50?' });
  assert.equal(e1, null);
  const msgs = (await cliente.rpc('conversation_messages', { p_conv: conv, p_after: 0 })).data as { id: number; body: string; alert: string | null; mine: boolean }[];
  assert.equal(msgs.at(-1)!.alert, 'dinheiro');
  assert.equal(msgs.at(-1)!.mine, false);
  const after = (await cliente.rpc('conversation_messages', { p_conv: conv, p_after: msgs.at(-2)!.id })).data as unknown[];
  assert.equal(after.length, 1, 'busca só as novas');

  // quem não participa não lê nem escreve
  assert.equal(((await leitor.rpc('conversation_messages', { p_conv: conv, p_after: 0 })).data as unknown[]).length, 0);
  assert.equal((await leitor.from('messages').select('id').eq('conversation_id', conv)).data!.length, 0);
  assert.match((await leitor.rpc('send_message', { p_conv: conv, p_body: 'Oi' })).error?.message ?? '', /not_allowed/);
  assert.ok((await cliente.from('messages').insert({ conversation_id: conv, sender_id: cId, body: 'direto' })).error);

  // denúncia: só a equipe vê, com o contexto; removida vira aviso
  const pix = msgs.at(-1)!.id;
  assert.match((await carlos.rpc('report_message', { p_message: pix, p_reason: 'golpe' })).error?.message ?? '', /not_allowed/, 'não denuncia a própria');
  assert.equal((await cliente.rpc('report_message', { p_message: pix, p_reason: 'golpe' })).error, null);
  assert.equal(((await cliente.rpc('admin_message_reports')).data as unknown[]).length, 0);
  const adm = await signIn('admin');
  const rep = ((await adm.rpc('admin_message_reports')).data as { report_id: number; body: string; context: unknown[] }[])[0];
  assert.match(rep.body, /Pix/);
  assert.ok(rep.context.length >= 2);
  assert.equal((await adm.rpc('admin_resolve_message_report', { p_report: rep.report_id, p_remove: true, p_note: 'Pedido de sinal' })).error, null);
  const gone = ((await cliente.rpc('conversation_messages', { p_conv: conv, p_after: 0 })).data as { id: number; body: string; removed: boolean }[]).find((m) => m.id === pix)!;
  assert.equal(gone.removed, true);
  assert.equal(gone.body, '');

  // bloqueio: o outro não manda mais mensagem nem pede conexão
  assert.equal((await cliente.rpc('set_block', { p_user: kId, p_block: true })).error, null);
  assert.match((await carlos.rpc('send_message', { p_conv: conv, p_body: 'Oi?' })).error?.message ?? '', /blocked/);
  assert.match((await carlos.rpc('connect_request', { p_user: cId })).error?.message ?? '', /not_allowed/);
  assert.equal((await carlos.rpc('member_card', { p_user: cId })).data, null, 'quem foi bloqueado não vê o perfil');
  assert.equal(((await cliente.rpc('member_card', { p_user: kId })).data as { state: string }).state, 'bloqueado');
  await cliente.rpc('set_block', { p_user: kId, p_block: false });
  void eId;
});

test('comunidades: bairro nasce ao entrar; grupo fechado só para quem participa; posts ficam fora do feed geral', async () => {
  const cliente = await signIn('cliente');
  const empresa = await signIn('empresa');
  const lojista = await signIn('lojista');
  const leitor = await viewer();
  const eId = await uid(empresa);

  // a comunidade do bairro é criada uma vez só
  const { data: hood } = await admin.from('neighborhoods').select('id').eq('slug', 'amambai').single();
  const a = (await empresa.rpc('ensure_community', { p_kind: 'bairro', p_ref: hood!.id })).data as string;
  const b = (await cliente.rpc('ensure_community', { p_kind: 'bairro', p_ref: hood!.id })).data as string;
  assert.equal(a, b);
  assert.equal((await empresa.rpc('join_community', { p_community: a })).data, 'ativo');
  const { data: cat } = await admin.from('service_categories').select('id').eq('active', true).limit(1).single();
  assert.ok((await empresa.rpc('ensure_community', { p_kind: 'profissao', p_ref: cat!.id })).data);

  // posts de comunidade não aparecem no feed geral, só na comunidade
  const vizinhos = (await admin.from('communities').select('id').eq('slug', 'bairro-centro').single()).data!.id;
  const general = (await leitor.rpc('feed_posts', { p_limit: 50 })).data as { body: string }[];
  assert.ok(!general.some((p) => p.body.includes('feira da Rua 14')));
  const inHood = (await leitor.rpc('feed_posts', { p_community: vizinhos })).data as { body: string }[];
  assert.ok(inHood.some((p) => p.body.includes('feira da Rua 14')));
  // só quem participa publica
  assert.ok((await empresa.from('posts').insert({ author_id: eId, kind: 'dia_a_dia', body: 'Oi vizinhos', community_id: vizinhos })).error);

  // grupo fechado: pedido, aprovação da moderação, publicações só para membros
  const grupo = (await admin.from('communities').select('id').eq('slug', 'maes-empreendedoras-cg-demo').single()).data!.id;
  assert.equal(((await cliente.rpc('feed_posts', { p_community: grupo })).data as unknown[]).length, 0);
  assert.equal((await cliente.rpc('join_community', { p_community: grupo })).data, 'pendente');
  assert.equal(((await cliente.rpc('feed_posts', { p_community: grupo })).data as unknown[]).length, 0, 'pendente ainda não vê');
  assert.match((await empresa.rpc('moderate_member', { p_community: grupo, p_user: await uid(cliente), p_action: 'aprovar' })).error?.message ?? '', /not_allowed/);
  assert.equal((await lojista.rpc('moderate_member', { p_community: grupo, p_user: await uid(cliente), p_action: 'aprovar' })).error, null);
  assert.equal(((await cliente.rpc('feed_posts', { p_community: grupo })).data as unknown[]).length, 1);
  const page = (await cliente.rpc('community_page', { p_slug: 'maes-empreendedoras-cg-demo' })).data as { members: number; my_status: string; can_moderate: boolean; pending: unknown };
  assert.equal(page.members, 2);
  assert.equal(page.can_moderate, false);
  assert.equal(page.pending, null, 'pedidos pendentes só para a moderação');
  // o último moderador não sai deixando o grupo sem moderação
  assert.match((await lojista.rpc('leave_community', { p_community: grupo })).error?.message ?? '', /last_moderator/);

  // grupo novo: nome com ofensa é barrado; quem cria modera
  assert.match((await cliente.rpc('create_community', { p_name: 'Grupo do idiota', p_about: null, p_open: true })).error?.message ?? '', /blocked_word/);
  const slug = (await cliente.rpc('create_community', { p_name: 'Corrida no Parque', p_about: 'Treinos aos sábados.', p_open: true })).data as string;
  assert.equal(slug, 'corrida-no-parque');
  assert.equal(((await cliente.rpc('community_page', { p_slug: slug })).data as { can_moderate: boolean }).can_moderate, true);
});
