import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 4, entrega 12: comunidades aprimoradas (tipos, regras, administração, enquetes, denúncias e recomendadas).
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;

test('grupos: tipos novos, quem cria administra, regras, moderadores e bairro sempre aberto', async () => {
  const cliente = await signIn('cliente');
  const leitor = await signIn('leitor');
  const empresa = await signIn('empresa');
  const lojista = await signIn('lojista');
  const [leitorId, empresaId] = [await uid(leitor), await uid(empresa)];
  // tipos que qualquer conta cria; bairro e profissão não
  assert.ok((await cliente.rpc('create_group', { p_name: 'Grupo bairro falso', p_about: null, p_open: true, p_kind: 'bairro', p_rules: null })).error);
  const { data: slug, error } = await cliente.rpc('create_group', { p_name: 'Empreendedoras do Centro', p_about: 'Ideias e parcerias.', p_open: false, p_kind: 'empreendedores', p_rules: '1. Respeito.' });
  assert.equal(error, null);
  const g = (await admin.from('communities').select('id, kind, open, rules').eq('slug', slug).single()).data!;
  assert.deepEqual([g.kind, g.open, g.rules], ['empreendedores', false, '1. Respeito.']);
  const page = (await cliente.rpc('community_page', { p_slug: slug })).data as { can_admin: boolean; my_role: string; rules: string };
  assert.equal(page.can_admin, true);
  assert.equal(page.my_role, 'admin');
  // as regras aparecem para quem ainda não entrou
  assert.equal(((await leitor.rpc('community_page', { p_slug: slug })).data as { rules: string }).rules, '1. Respeito.');
  // só o administrador edita
  assert.ok((await leitor.rpc('update_community', { p_community: g.id, p_about: 'invadido', p_rules: null, p_open: true, p_photo: null, p_cover: null })).error);
  assert.equal((await cliente.rpc('update_community', { p_community: g.id, p_about: 'Novo sobre.', p_rules: 'Novas regras.', p_open: false, p_photo: null, p_cover: null })).error, null);
  // foto só da pasta de quem edita
  assert.ok((await cliente.rpc('update_community', { p_community: g.id, p_about: null, p_rules: null, p_open: false, p_photo: `${leitorId}/cphoto-x.webp`, p_cover: null })).error);
  // pessoas entram (fechado: pendente), a moderação aprova
  await leitor.rpc('join_community', { p_community: g.id });
  await empresa.rpc('join_community', { p_community: g.id });
  assert.equal((await cliente.rpc('moderate_member', { p_community: g.id, p_user: leitorId, p_action: 'aprovar' })).error, null);
  assert.equal((await cliente.rpc('moderate_member', { p_community: g.id, p_user: empresaId, p_action: 'aprovar' })).error, null);
  // administrador nomeia moderador; moderador aprova, mas não nomeia nem tira o administrador
  assert.equal((await cliente.rpc('moderate_member', { p_community: g.id, p_user: leitorId, p_action: 'moderador' })).error, null);
  assert.ok((await leitor.rpc('moderate_member', { p_community: g.id, p_user: empresaId, p_action: 'moderador' })).error, 'moderador não nomeia');
  assert.ok((await leitor.rpc('moderate_member', { p_community: g.id, p_user: await uid(cliente), p_action: 'remover' })).error, 'não remove quem administra');
  assert.equal((await cliente.rpc('moderate_member', { p_community: g.id, p_user: leitorId, p_action: 'membro' })).error, null);
  // membros: lista para quem vê o grupo, sem pendentes; quem não participa de um grupo fechado não vê
  const people = (await empresa.rpc('community_people', { p_community: g.id })).data as { role: string }[];
  assert.equal(people.length, 3);
  assert.equal(((await lojista.rpc('community_people', { p_community: g.id })).data as unknown[]).length, 0);
  // bairro continua aberto mesmo se pedirem para fechar (equipe edita)
  const bairro = (await admin.from('communities').select('id').eq('slug', 'bairro-centro').single()).data!.id;
  assert.ok((await lojista.rpc('update_community', { p_community: bairro, p_about: null, p_rules: null, p_open: false, p_photo: null, p_cover: null })).error, 'bairro não tem dono');
  // o criador antigo (papel "moderador") conta como administrador
  const maes = (await admin.from('communities').select('id, slug').eq('slug', 'maes-empreendedoras-cg-demo').single()).data!;
  assert.equal(((await lojista.rpc('community_page', { p_slug: maes.slug })).data as { can_admin: boolean }).can_admin, true);
  assert.ok((await anon().rpc('community_people', { p_community: g.id })).error);
});

test('enquete: só no grupo, só quem participa vota, resultado depois do voto, prazo', async () => {
  const lojista = await signIn('lojista');
  const leitor = await signIn('leitor');
  const empresa = await signIn('empresa');
  const lojistaId = await uid(lojista);
  const viz = (await admin.from('communities').select('id').eq('slug', 'bairro-centro').single()).data!.id;
  const post = (await lojista.from('posts').insert({ author_id: lojistaId, kind: 'dia_a_dia', body: 'Qual o melhor dia para a feira?', community_id: viz }).select('id').single()).data!.id as string;
  const fora = (await lojista.from('posts').insert({ author_id: lojistaId, kind: 'dia_a_dia', body: 'Publicação fora de grupo para testar.' }).select('id').single()).data!.id as string;
  try {
    assert.ok((await lojista.rpc('create_poll', { p_post: fora, p_question: 'Fora de grupo?', p_options: ['Sim', 'Não'], p_days: 3 })).error, 'só em grupo');
    assert.ok((await leitor.rpc('create_poll', { p_post: post, p_question: 'De outra pessoa?', p_options: ['Sim', 'Não'], p_days: 3 })).error, 'só quem publicou');
    assert.ok((await lojista.rpc('create_poll', { p_post: post, p_question: 'Uma opção só?', p_options: ['Sim'], p_days: 3 })).error, '2 a 5 opções');
    assert.ok((await lojista.rpc('create_poll', { p_post: post, p_question: 'Repetidas?', p_options: ['Sim', 'sim'], p_days: 3 })).error, 'opções diferentes');
    assert.ok((await lojista.rpc('create_poll', { p_post: post, p_question: 'Prazo longo?', p_options: ['Sim', 'Não'], p_days: 30 })).error, 'prazo');
    assert.equal((await lojista.rpc('create_poll', { p_post: post, p_question: 'Qual o melhor dia?', p_options: ['Sábado', 'Domingo'], p_days: 3 })).error, null);
    const view = async (c: Client) => ((await c.rpc('poll_view', { p_posts: [post] })).data as { my_vote: number | null; total: number; can_vote: boolean; options: { id: number; votes: number | null }[] }[])[0];
    // o leitor participa do bairro: vê sem números até votar
    const v0 = await view(leitor);
    assert.equal(v0.can_vote, true);
    assert.equal(v0.options[0].votes, null);
    assert.equal((await leitor.rpc('vote_poll', { p_post: post, p_option: v0.options[0].id })).error, null);
    const v1 = await view(leitor);
    assert.equal(v1.options[0].votes, 1);
    // trocar o voto não duplica
    assert.equal((await leitor.rpc('vote_poll', { p_post: post, p_option: v0.options[1].id })).error, null);
    assert.equal((await view(leitor)).total, 1);
    // a autora vê os números; quem não participa vê (grupo aberto) mas não vota
    assert.equal((await view(lojista)).options[1].votes, 1);
    assert.equal((await view(empresa)).can_vote, false);
    assert.ok((await empresa.rpc('vote_poll', { p_post: post, p_option: v0.options[0].id })).error);
    // tabelas fechadas
    const direct = await leitor.from('post_poll_votes').select('user_id');
    assert.ok(direct.error || direct.data!.length === 0);
    // encerrada: não vota mais, e todos veem o resultado
    await admin.from('post_polls').update({ closes_at: new Date(Date.now() - 1000).toISOString() }).eq('post_id', post);
    assert.ok((await leitor.rpc('vote_poll', { p_post: post, p_option: v0.options[0].id })).error);
  } finally {
    await admin.from('posts').delete().in('id', [post, fora]);
  }
});

test('denúncia de publicação do grupo chega à moderação, que oculta ou mantém; recomendadas', async () => {
  const lojista = await signIn('lojista');
  const cliente = await signIn('cliente');
  const leitor = await signIn('leitor');
  const [lojistaId, clienteId] = [await uid(lojista), await uid(cliente)];
  const viz = (await admin.from('communities').select('id').eq('slug', 'bairro-centro').single()).data!.id;
  const post = (await cliente.from('posts').insert({ author_id: clienteId, kind: 'dia_a_dia', body: 'Vendo rifa, me chama no privado.', community_id: viz }).select('id').single()).data!.id as string;
  try {
    await admin.from('community_members').update({ role: 'moderador' }).eq('community_id', viz).eq('user_id', lojistaId);
    await leitor.from('post_reports').insert({ reporter_id: await uid(leitor), post_id: post, reason: 'golpe_ou_cobranca' });
    const reps = (await lojista.rpc('community_reports', { p_community: viz })).data as { post_id: string; reports: number }[];
    assert.ok(reps.some((r) => r.post_id === post));
    assert.equal(((await cliente.rpc('community_reports', { p_community: viz })).data as unknown[]).length, 0, 'só moderação');
    assert.ok((await cliente.rpc('community_dismiss_reports', { p_post: post })).error);
    assert.equal((await lojista.rpc('community_dismiss_reports', { p_post: post })).error, null);
    assert.equal(((await lojista.rpc('community_reports', { p_community: viz })).data as { post_id: string }[]).some((r) => r.post_id === post), false);
    await leitor.from('post_reports').insert({ reporter_id: await uid(leitor), post_id: post, reason: 'spam' });
    assert.equal((await lojista.rpc('moderate_community_post', { p_post: post })).error, null);
    assert.equal((await admin.from('post_reports').select('status').eq('post_id', post).eq('reason', 'spam').single()).data!.status, 'procedente');
    // recomendadas: só grupos de que a pessoa não participa
    const rec = (await leitor.rpc('recommended_communities')).data as { id: string }[];
    assert.equal(rec.some((r) => r.id === viz), false);
    assert.ok((await anon().rpc('recommended_communities')).error);
  } finally {
    await admin.from('posts').delete().eq('id', post);
    await admin.from('community_members').update({ role: 'membro' }).eq('community_id', viz).eq('user_id', lojistaId);
  }
});
