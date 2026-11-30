import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeHref, adminSection, areaFor, mainItems, navItems, profileLinks, screenTitle, showBottomNav } from '../../src/lib/nav.ts';

const visitor = { loggedIn: false, hasProfile: false, isAdmin: false };
const provider = { loggedIn: true, hasProfile: true, isAdmin: false };
const adm = { loggedIn: true, hasProfile: false, isAdmin: true };

test('área pelo caminho e barra principal em todas as telas', () => {
  assert.equal(areaFor('/'), 'busca');
  assert.equal(areaFor('/p/carlos-demo'), 'busca');
  assert.equal(areaFor('/painel/atendimento'), 'prestador');
  assert.equal(areaFor('/admin'), 'admin');
  assert.equal(areaFor('/painelx'), 'busca');
  assert.equal(showBottomNav('/buscar'), true);
  assert.equal(showBottomNav('/painel'), true);
  assert.equal(showBottomNav('/admin'), true);
});

test('barra principal: cinco itens, sem repetição, Perfil leva ao login para visitante', () => {
  assert.deepEqual(mainItems(visitor).map((i) => i.label), ['Início', 'Rede', 'Criar', 'Descobrir', 'Perfil']);
  assert.equal(mainItems(visitor).at(-1)!.href, '/entrar');
  assert.equal(mainItems(provider).at(-1)!.href, '/perfil');
  assert.equal(new Set(mainItems(provider).map((i) => i.href)).size, 5);
});

test('Perfil reúne os atalhos; painel e administração conforme a conta', () => {
  const ids = (v: typeof visitor) => profileLinks(v).map((i) => i.testid);
  const client = { loggedIn: true, hasProfile: false, isAdmin: false };
  assert.ok(!ids(client).includes('perfil-admin'));
  assert.equal(profileLinks(client).find((i) => i.testid === 'perfil-painel')!.href, '/sou-prestador');
  assert.equal(profileLinks(provider).find((i) => i.testid === 'perfil-painel')!.href, '/painel');
  assert.equal(profileLinks(client)[0].href, '/agenda'); // a Agenda fica no topo do Perfil
  assert.ok(ids(adm).includes('perfil-admin'));
  assert.equal(new Set(profileLinks(adm).map((i) => i.href)).size, profileLinks(adm).length);
});

test('abas por área: prestador e admin só para quem tem permissão; sem atalhos repetidos da barra', () => {
  const labels = (a: Parameters<typeof navItems>[0], v: typeof visitor) => navItems(a, v).map((i) => i.label);
  assert.deepEqual(labels('busca', provider), []);
  assert.deepEqual(labels('prestador', provider), ['Visão geral', 'Pedidos para mim', 'Meu perfil', 'Serviços e fotos', 'Pacotes que eu faço', 'Onde atendo', 'Disponibilidade', 'Verificação do perfil', 'Prévia do perfil']);
  assert.deepEqual(labels('prestador', visitor), []);
  assert.deepEqual(labels('admin', provider), []);
  assert.equal(labels('admin', adm)[0], 'Visão geral');
  assert.ok(!labels('admin', adm).includes('Voltar ao início'));
});

test('item ativo: exato, prefixo e seção do admin', () => {
  const main = mainItems(provider);
  assert.equal(activeHref(main, '/'), '/');
  assert.equal(activeHref(main, '/hoje'), '/descobrir');
  assert.equal(activeHref(main, '/agendar/trocar-chuveiro'), '/descobrir');
  assert.equal(activeHref(main, '/p/carlos-demo'), '/descobrir');
  assert.equal(activeHref(main, '/vagas/abc'), '/descobrir');
  assert.equal(activeHref(main, '/comunidade/abc'), '/');
  assert.equal(activeHref(main, '/momentos/abc'), '/');
  assert.equal(activeHref(main, '/publicar'), '/criar');
  assert.equal(activeHref(main, '/conexoes'), '/rede');
  assert.equal(activeHref(main, '/mensagens/abc'), '/rede');
  assert.equal(activeHref(main, '/comunidades/vila'), '/rede');
  assert.equal(activeHref(main, '/pedidos/abc'), '/perfil');
  assert.equal(activeHref(main, '/agenda'), '/perfil');
  assert.equal(activeHref(main, '/perfil'), '/perfil');
  const pro = navItems('prestador', provider);
  assert.equal(activeHref(pro, '/painel'), '/painel');
  assert.equal(activeHref(pro, '/painel/servicos'), '/painel/servicos');
  const a = navItems('admin', adm);
  assert.equal(activeHref(a, '/admin', null), '/admin?aba=visao');
  assert.equal(activeHref(a, '/admin', 'perfis'), '/admin?aba=perfis');
  assert.equal(adminSection('inexistente'), 'visao');
  assert.equal(screenTitle('/admin', 'denuncias'), 'Administração · Denúncias');
  assert.equal(screenTitle('/admin', 'palavras'), 'Administração · Palavras bloqueadas');
  assert.equal(screenTitle('/notificacoes'), 'Notificações');
  assert.equal(screenTitle('/painel/disponibilidade'), 'Disponibilidade');
  assert.equal(screenTitle('/comunidade/abc'), 'Publicação');
  assert.equal(screenTitle('/comunidade/abc/editar'), 'Editar publicação');
});

test('filtros do feed: leitura segura, URL que mantém a seleção e cursor estável', async () => {
  const { readFilters, feedHref, decodeCursor, encodeCursor } = await import('../../src/lib/posts-shared.ts');
  assert.deepEqual(readFilters({ tipo: 'pedido', categoria: 'eletrica-e-climatizacao', bairro: '12' }), { mode: 'para_voce', kind: 'pedido', category: 'eletrica-e-climatizacao', neighborhood: 12, following: false });
  assert.deepEqual(readFilters({ tipo: 'x', categoria: '<script>', bairro: '-1' }), { mode: 'para_voce', kind: null, category: null, neighborhood: null, following: false });
  const f = readFilters({ tipo: 'trabalho', bairro: '3' });
  assert.equal(feedHref(f), '/?tipo=trabalho&bairro=3');
  assert.equal(feedHref(f, { pages: 2 }), '/?tipo=trabalho&bairro=3&pagina=2');
  assert.equal(feedHref(f, { kind: null, neighborhood: null }), '/');
  assert.equal(readFilters({ seguindo: '1' }).following, true);
  assert.equal(feedHref(readFilters({ seguindo: '1' })), '/?aba=seguindo');
  const c = encodeCursor({ createdAt: '2026-11-25T19:00:00.123456+00:00', id: '5cdbd068-4211-4ce4-8c9b-d0a9c883cf93' });
  assert.deepEqual(decodeCursor(c), { before: '2026-11-25T19:00:00.123456+00:00', beforeId: '5cdbd068-4211-4ce4-8c9b-d0a9c883cf93' });
  assert.equal(decodeCursor('lixo'), null);
});

test('reações: resumo com total e o tipo mais usado', async () => {
  const { reactionSummary, isReaction } = await import('../../src/lib/posts-shared.ts');
  assert.equal(reactionSummary({}), '');
  assert.equal(reactionSummary({ valeu: 1 }), '1 reação · Valeu');
  assert.equal(reactionSummary({ valeu: 2, inspirou: 5 }), '7 reações · mais: Inspirou');
  assert.equal(isReaction('to_junto'), true);
  assert.equal(isReaction('util'), false);
});

test('V5: abas do feed na URL (Para você é o padrão; ?seguindo=1 antigo abre Seguindo) e cursor de cada aba', async () => {
  const { readFilters, feedHref, nextCursor, hasFilters } = await import('../../src/lib/posts-shared.ts');
  assert.equal(readFilters({}).mode, 'para_voce');
  assert.equal(readFilters({ aba: 'recentes' }).mode, 'recentes');
  assert.equal(readFilters({ aba: 'seguindo' }).mode, 'seguindo');
  assert.equal(readFilters({ seguindo: '1' }).mode, 'seguindo');
  assert.equal(readFilters({ aba: '<x>' }).mode, 'para_voce');
  const f = readFilters({ aba: 'recentes', tipo: 'pedido' });
  assert.equal(feedHref(f), '/?aba=recentes&tipo=pedido');
  assert.equal(feedHref(f, { mode: 'para_voce' }), '/?tipo=pedido');
  assert.equal(hasFilters(readFilters({ aba: 'seguindo' })), false, 'trocar de aba não é filtro');
  assert.equal(nextCursor('para_voce', [{ id: 'a', createdAt: 'x' }, { id: 'b', createdAt: 'y' }], 12), 'o14');
  assert.equal(nextCursor('recentes', [{ id: '7f9c2b1e-0000-4000-8000-000000000000', createdAt: '2026-11-30T10:00:00.123456+00:00' }], 0), '2026-11-30T10:00:00.123456+00:00_7f9c2b1e-0000-4000-8000-000000000000');
});

test('V5: Criar oferece todas as formas de publicar, conforme a conta', async () => {
  const { createOptions } = await import('../../src/lib/create-options.ts');
  const member = createOptions({ isProvider: false });
  const pro = createOptions({ isProvider: true });
  assert.deepEqual(member.filter((o) => o.group === 'feed').map((o) => o.title),
    ['Publicar texto', 'Publicar foto ou carrossel', 'Publicar vídeo', 'Mostrar trabalho realizado', 'Pedir indicação', 'Divulgar negócio', 'Publicar novidade da loja', 'Compartilhar oportunidade']);
  assert.equal(member.find((o) => o.key === 'trabalho')!.href, '/sou-prestador');
  assert.equal(pro.find((o) => o.key === 'trabalho')!.href, '/publicar?tipo=trabalho');
  assert.equal(pro.find((o) => o.key === 'negocio')!.href, '/publicar?tipo=divulgacao');
  assert.equal(new Set(member.map((o) => o.key)).size, member.length);
  for (const k of ['momento', 'encontro', 'evento', 'vaga', 'produto']) assert.ok(member.some((o) => o.key === k), k);
});
