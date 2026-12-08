import { test, type Page } from '@playwright/test';
import { admin, demoEmail, expect, login, reseed, enter } from './helpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => { await reseed(); });
test.afterAll(async () => { await reseed(); });

async function fillWhere(page: Page) {
  await page.getByLabel('Bairro em Campo Grande').selectOption({ label: 'Centro' });
  await page.getByLabel('Rua, número e complemento').fill('Rua 14 de Julho, 1000, apto 3');
  await page.getByLabel('Seu WhatsApp (com DDD)').fill('(67) 99999-0000');
}

test('tela inicial: amanhecer, grade de seis botões, últimas publicações, sem seções vazias e sem links repetidos no menu', async ({ page, isMobile }) => {
  await enter(page, '/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^(Bom dia|Boa tarde|Boa noite), Léo\.$/);
  // com o versículo ligado, ele fica na foto no lugar da frase do app
  await expect(page.getByTestId('home-dawn').getByTestId('home-versiculo')).toBeVisible();
  // foto real do céu conforme o horário, carregada e com o crédito da licença
  const foto = page.getByTestId('home-dawn').locator('img');
  await expect(foto).toHaveAttribute('alt', /Céu|Pôr do sol/);
  await expect.poll(() => foto.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(page.getByTestId('foto-credito')).toHaveAttribute('href', /commons\.wikimedia\.org/);
  // V5: a Início é o feed. Campo "O que você quer compartilhar hoje?" leva ao Criar, com todas as opções
  const feed = page.getByTestId('home-feed');
  await expect(page.getByTestId('home-compose')).toHaveAttribute('href', '/criar');
  await expect(page.getByTestId('home-compose')).toContainText('O que você quer compartilhar hoje?');
  // sem nenhum Momento no ar, a faixa some (o Criar continua na barra de baixo e no topo)
  await expect(page.getByTestId('stories-bar')).toHaveCount(0);
  expect(await feed.getByTestId('post').count()).toBeGreaterThanOrEqual(2);
  // tipo, categoria e bairro ficam guardados no botão Filtros
  await expect(feed.getByTestId('feed-filters-btn')).toBeVisible();
  await expect(feed.getByTestId('feed-tabs')).toBeHidden();
  await feed.getByTestId('feed-filters-btn').click();
  await expect(feed.getByTestId('feed-tabs')).toBeVisible();
  await feed.getByTestId('feed-filters-btn').click();
  await expect(feed.getByTestId('client-review').first()).toContainText('5 de 5');
  await expect(page.getByTestId('home-quote')).toHaveText('Servir bem é a nossa forma de cuidar do próximo.');
  // rede social com o trabalho em primeiro plano: Vagas e Meu currículo sempre à mostra.
  // Celular e tablet: botões Vagas, Meu currículo, Serviços e Mais (com o resto). Computador largo: coluna à esquerda.
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  if (wide) {
    await expect(page.getByTestId('home-areas')).toBeHidden();
    const side = page.getByTestId('side-areas').getByRole('link');
    await expect(side).toHaveText(['Vagas', 'Meu currículo', 'Anunciar vaga', 'Serviços', 'Para hoje', 'Comércio', 'Comunidade', 'Sou prestador']);
    expect(await side.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(['/vagas', '/curriculo', '/vagas/nova', '/servicos', '/hoje', '/comercio', '/comunidade', '/sou-prestador']);
  } else {
    await expect(page.getByTestId('side-areas')).toBeHidden();
    const areas = page.getByTestId('home-areas').locator(':scope > a');
    await expect(areas).toHaveText(['Vagas', 'Meu currículo', 'Serviços']);
    expect(await areas.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(['/vagas', '/curriculo', '/servicos']);
    await page.getByTestId('area-mais').locator('summary').click();
    await expect(page.getByTestId('area-mais').getByRole('link')).toHaveText(['Anunciar vaga', 'Para hoje', 'Comércio', 'Comunidade', 'Sou prestador']);
    await page.getByTestId('area-mais').locator('summary').click();
  }
  // cartão de vagas: no meio do feed (depois da terceira publicação) no celular, na coluna da direita no computador largo
  await expect(page.getByTestId(wide ? 'coluna-vagas' : 'feed-vagas')).toBeVisible();
  await expect(page.getByTestId(wide ? 'feed-vagas' : 'coluna-vagas')).toBeHidden();
  const vagas = page.getByTestId(wide ? 'coluna-vagas' : 'feed-vagas');
  await expect(vagas.getByTestId('feed-vaga').first()).toBeVisible();
  await expect(vagas.getByTestId('feed-vagas-curriculo')).toHaveAttribute('href', '/curriculo');
  await expect(vagas.getByTestId('feed-vagas-anunciar')).toHaveAttribute('href', '/vagas/nova');
  expect(await page.locator('#feed > article').evaluateAll((els) => els.findIndex((e) => e.getAttribute('data-testid') === 'feed-vagas'))).toBe(3);
  await expect(page.getByTestId('next-meeting')).toHaveCount(0);
  // topo: busca, mensagens, notificações e a foto de quem está usando
  await expect(page.getByTestId('top-me')).toHaveAttribute('href', '/perfil');
  await expect(page.getByTestId('inbox-link')).toBeVisible();
  await expect(page.getByTestId('bell')).toBeVisible();

  await page.goto('/descobrir');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Descobrir Campo Grande');
  // grade de seis botões, igual para todas as contas: 2 colunas no celular, 3 no computador
  const tiles = page.getByTestId('home-grid').getByRole('link');
  await expect(tiles).toHaveText([/Preciso de um serviço/, /Ofereço meus serviços/, /Procuro emprego/, /Ofereço uma vaga/, /Comércio/, /Comunidade/]);
  expect(await tiles.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(['/servicos', '/sou-prestador', '/vagas', '/vagas/nova', '/comercio', '/comunidade']);
  const tops = await tiles.evaluateAll((as) => as.map((a) => Math.round(a.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(isMobile ? 3 : 2);
  for (const t of await tiles.all()) expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByTestId('cta-hoje')).toHaveText(/Preciso para hoje/);
  await expect(page.getByTestId('home-search').getByLabel('Buscar serviço ou profissional')).toBeVisible();
  await expect(page.getByTestId('descobrir-vaga').first()).toBeVisible();
  // seções sem dados não aparecem
  for (const empty of ['Indicados pela sua rede', 'Eventos esta semana', 'Ninguém confirmou ainda hoje', 'Nenhuma vaga aberta agora']) {
    await expect(page.getByText(empty)).toHaveCount(0);
  }
  // sem menu lateral: a mesma navegação na barra inferior (celular) e na superior (computador), sem repetição
  const nav = page.getByRole('navigation', { name: isMobile ? 'Navegação rápida' : 'Principal' });
  await expect(nav.getByRole('link')).toHaveText(['Início', 'Rede', 'Criar', 'Descobrir', 'Perfil']);
  await expect(nav.getByRole('link', { name: 'Descobrir' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('aside')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Menu/ })).toHaveCount(0);
  const hrefs = await nav.getByRole('link').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(hrefs.length);
});

test('cliente agenda "Trocar chuveiro" sem preço fixo; o profissional informa o valor e conclui', async ({ page, browser }) => {
  await enter(page, '/servicos', 'cliente');
  await page.getByTestId('package-card').filter({ hasText: 'Trocar chuveiro' }).getByTestId('agendar').click();
  await expect(page).toHaveURL(/\/agendar\/trocar-chuveiro$/);
  await expect(page.getByTestId('price-note').first()).toHaveText('Valor com o profissional');
  await expect(page.getByTestId('includes')).toContainText('Instalação e teste do novo');
  await expect(page.getByTestId('excludes')).toContainText('Chuveiro novo');

  // o primeiro dia livre já vem escolhido (hoje, enquanto houver faixa)
  const hour = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Campo_Grande' }).format(new Date()));
  if (hour < 20) await expect(page.getByLabel(/Hoje/)).toBeChecked();
  await page.getByLabel(/Trocar a resistência do chuveiro antigo também/).check();
  await expect(page.getByTestId('total')).toHaveText('Combinado com o profissional');
  await page.getByLabel(/Trocar a resistência do chuveiro antigo também/).uncheck();
  await fillWhere(page);
  await expect(page.getByTestId('summary')).toContainText('Centro');
  await expect(page.getByTestId('valor-explica')).toBeVisible();
  await expect(page.getByTestId('summary')).not.toContainText('R$');
  await page.getByRole('button', { name: 'Confirmar agendamento' }).click();

  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]+\?novo=1$/);
  const bookingUrl = new URL(page.url()).pathname;
  await expect(page.getByTestId('booking-created')).toBeVisible();
  await expect(page.getByTestId('status-now')).toContainText('Solicitado');
  await expect(page.getByTestId('booking-total')).toHaveText('O profissional informa o valor');
  // só um eletricista atende: já vem escolhido; o contato aparece só depois da confirmação
  await expect(page.getByTestId('booking-provider')).toContainText('Elétrica Pantanal (demo)');
  await expect(page.getByRole('link', { name: 'Falar no WhatsApp' })).toHaveCount(0);
  await page.goto('/agenda');
  await expect(page.getByTestId('agenda-item').first()).toContainText('Trocar chuveiro');
  await page.goto('/');
  await expect(page.getByTestId('next-meeting')).toContainText('Trocar chuveiro');
  await page.goto(bookingUrl);
  const { data: priv } = await admin.from('booking_private').select('contact_phone').eq('booking_id', bookingUrl.split('/').pop()!).single();
  expect(priv!.contact_phone).toBe('67999990000');

  // profissional confirma e avança
  const pro = await (await browser.newContext()).newPage();
  await pro.goto('/entrar?next=%2Fpainel%2Fpedidos');
  await login(pro, demoEmail('prestador-pantanal'));
  const card = pro.getByTestId('provider-booking').filter({ hasText: 'Trocar chuveiro' });
  await expect(card.getByTestId('client-contact')).toContainText('aparecem quando você confirmar');
  await expect(card.getByTestId('client-contact')).not.toContainText('14 de Julho');
  await card.getByRole('button', { name: 'Confirmar' }).click();
  await expect(pro.getByTestId('provider-msg')).toContainText('Pedido confirmado');
  await expect(card.getByTestId('client-contact')).toContainText('Rua 14 de Julho, 1000, apto 3');
  await card.getByRole('button', { name: 'Estou a caminho' }).click();
  await expect(card).toHaveAttribute('data-status', 'a_caminho');

  await page.reload();
  await expect(page.getByTestId('status-now')).toContainText('A caminho');
  await expect(page.getByRole('link', { name: 'Falar no WhatsApp' })).toHaveAttribute('href', /wa\.me\/5567900000/);

  await card.getByRole('button', { name: 'Comecei o serviço' }).click();
  await expect(card).toHaveAttribute('data-status', 'em_andamento');
  // sem valor informado não conclui
  await card.getByRole('button', { name: 'Terminei o serviço' }).click();
  await expect(pro.getByTestId('provider-msg')).toContainText('valor');
  await expect(card).toHaveAttribute('data-status', 'em_andamento');
  await card.getByTestId('quote-form').getByLabel('Valor em reais').fill('150');
  await card.getByTestId('quote-form').getByRole('button', { name: 'Informar valor' }).click();
  await expect(pro.getByTestId('provider-msg')).toContainText('Valor informado ao cliente');
  await page.reload();
  await expect(page.getByTestId('booking-total')).toHaveText('R$ 150');
  await card.getByRole('button', { name: 'Terminei o serviço' }).click();
  await expect(card).toHaveAttribute('data-status', 'concluido');
  await expect(card).toContainText('Comissão da plataforma: R$ 18');
  await card.getByRole('button', { name: 'Recebi R$ 150' }).click();
  await expect(pro.getByTestId('provider-msg')).toContainText('Pagamento registrado');

  await page.reload();
  await expect(page.getByTestId('status-now')).toContainText('Concluído');
  await expect(page.getByTestId('booking-items')).toContainText('Pix na entrega · pago');
  // avaliação: última etapa
  await page.getByLabel('5 de 5: Excelente').check({ force: true });
  await page.getByLabel('Comentário (opcional)').fill('Chegou no horário e deixou tudo limpo.');
  await page.getByRole('button', { name: 'Enviar avaliação' }).click();
  await expect(page.getByTestId('booking-msg')).toContainText('Obrigado pela avaliação');
  await expect(page.getByTestId('status-now')).toContainText('Avaliação');
  await expect(page.getByTestId('review-done')).toContainText('5 de 5');
  await page.goto('/pedidos');
  await expect(page.getByTestId('my-booking').first()).toContainText('Concluído');
});

test('com mais de um profissional, o cliente escolhe entre os melhores; a equipe vê e troca', async ({ page, browser }) => {
  await page.goto('/entrar?next=%2Fagendar%2Fdesentupir-pia');
  await login(page, demoEmail('cliente'));
  await page.getByText('Amanhã', { exact: true }).click();
  await expect(page.getByLabel(/Amanhã/)).toBeChecked();
  await fillWhere(page);
  await page.getByRole('button', { name: /Confirmar agendamento/ }).click();
  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]+\?novo=1$/);
  const id = new URL(page.url()).pathname.split('/').pop()!;
  const cands = page.getByTestId('candidate');
  await expect(cands).toHaveCount(2); // Carlos (atende o Centro) e Hidro (cidade toda); Marcos só no Carandá Bosque
  await expect(cands.filter({ hasText: 'Carlos Hidráulica (demo)' })).toHaveCount(1);
  await expect(cands.first()).not.toContainText('Atende hoje'); // o pedido é para amanhã
  await cands.filter({ hasText: 'Hidro Cidade (demo)' }).getByRole('button', { name: 'Escolher' }).click();
  await expect(page.getByTestId('booking-msg')).toContainText('Profissional escolhido');
  await expect(page.getByTestId('booking-provider')).toContainText('Hidro Cidade (demo)');

  // outro cliente não abre o pedido (RLS)
  const other = await (await browser.newContext()).newPage();
  await other.goto(`/entrar?next=${encodeURIComponent(`/pedidos/${id}`)}`);
  await login(other, demoEmail('empresa'));
  await expect(other.getByText('Pedido #')).toHaveCount(0);

  // equipe: lista, atribui outro e o cliente cancela
  const adm = await (await browser.newContext()).newPage();
  await adm.goto('/entrar?next=%2Fadmin%2Fpedidos%3Fstatus%3Dabertos');
  await login(adm, demoEmail('admin'));
  await adm.getByTestId('admin-booking').filter({ hasText: 'Desentupir pia' }).getByRole('link').click();
  await expect(adm.getByTestId('admin-provider')).toContainText('Hidro Cidade (demo)');
  await adm.getByLabel('Atribuir ou trocar').selectOption({ label: 'Carlos Hidráulica (demo)' });
  await adm.getByTestId('assign-form').getByRole('button', { name: 'Salvar' }).click();
  await expect(adm.getByTestId('admin-booking-msg')).toContainText('Profissional atribuído');
  await expect(adm.getByTestId('admin-provider')).toContainText('Carlos Hidráulica (demo)');

  await page.reload();
  await expect(page.getByTestId('booking-provider')).toContainText('Carlos Hidráulica (demo)');
  await page.getByText('Cancelar pedido', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expect(page.getByTestId('booking-msg')).toContainText('Pedido cancelado');
  await expect(page.getByTestId('status-now')).toContainText('Cancelado');
});

test('equipe edita o pacote sem campo de preço e o cliente vê o que está incluso', async ({ page }) => {
  await page.goto('/entrar?next=%2Fadmin%2Fpacotes');
  await login(page, demoEmail('admin'));
  const pkg = page.locator('[data-testid="admin-package"][data-slug="copia-de-chave"]');
  await pkg.locator('summary').click();
  await expect(pkg.getByLabel(/Preço/)).toHaveCount(0);
  const old = (await admin.from('service_packages').select('includes').eq('slug', 'copia-de-chave').single()).data!.includes;
  await pkg.getByLabel('Está incluso (um por linha)', { exact: true }).fill('Cópia feita na hora');
  await pkg.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByTestId('pkg-msg')).toContainText('“Cópia de chave” salvo.');
  await page.goto('/servicos/portas-janelas-e-seguranca');
  const card = page.getByTestId('package-card').filter({ hasText: 'Cópia de chave' });
  await expect(card).toContainText('feita na hora');
  await expect(card.getByTestId('price-note')).toHaveText('Valor com o profissional');
  await admin.from('service_packages').update({ includes: old }).eq('slug', 'copia-de-chave');
});
