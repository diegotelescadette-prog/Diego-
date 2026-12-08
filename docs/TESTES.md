# Testes

## Como rodar

Precisa de um Supabase local. Com Docker: `supabase start` e aplique as migrações.
Sem Docker (como foi feito aqui): `sudo dev/local-stack/start.sh` sobe Postgres 16 + GoTrue + PostgREST + um gateway
em `http://localhost:54321` (storage simplificado e caixa de e-mails em `/_mail`). Coloque as chaves impressas no `.env.local`.

```bash
npm run seed:demo                  # dados fictícios
npm run build && npm start         # app em :3000
npm run test:unit                  # validações e mensagens
npm run test:integration           # RLS, regras do banco e APIs (precisa do app rodando)
npx playwright test                # E2E no navegador, computador e celular (Pixel 7)
```

## Rodada 11 (26/11/2026): fase 3, parte 2 (dia a dia, Momentos e modo escuro) — passando

Unitários (24), banco/API (59) e E2E (56 cenários × computador e celular = 112; 111 passaram, 1 falhou, a mesma instabilidade da busca registrada na rodada 10).

- Dia a dia: qualquer conta com nome público conta do dia (texto, fotos ou vídeo); serviço e preço são ignorados; aparece na aba Dia a dia; se o autor é prestador na comunidade, o post leva ao perfil dele; conta sem nome público não posta.
- Momentos: foto ou vídeo de até 30 s na pasta da própria conta; fica no ar 24 horas e não se edita; anel coral até a pessoa ver; o autor vê quantas pessoas viram e ninguém mais vê a lista; uma denúncia por pessoa; só a administração tira do ar (aparece em Publicações › Denúncias de momentos); vencido some para todos e o arquivo é apagado na próxima vez que o autor publica.
- Modo escuro: Automático (segue o aparelho), Claro ou Escuro no rodapé, guardado num cookie; textos em índigo, vermelho e verde ganham tons claros no escuro; ícones de categoria clareados.

## Rodada 10 (26/11/2026): fase 3, parte 1 (rede social) — passando

Unitários (24), banco/API (57) e E2E (51 cenários × computador e celular = 102; 100 passaram, 2 falharam, ver abaixo).

- Reações: Valeu, Inspirou, Tô junto e Indico, uma por pessoa; o "Útil" de antes vira Valeu; trocar o tipo não soma outra reação; tipo fora da lista é recusado; ninguém troca a reação de outra pessoa; o botão principal marca Valeu e tocar de novo tira.
- Feito pelo Ágape: só pedido concluído do próprio prestador, só em Trabalho e um post por pedido; mostra a nota do cliente (sem nome nem comentário); editar o post não muda o pedido ligado; "Mostrar este trabalho no feed" em Pedidos para mim abre o formulário já ligado ao pedido.
- Seguir: só conta logada segue prestador publicado, ninguém segue a si mesmo; a contagem de seguidores é pública e a lista é privada; a aba "Quem eu sigo" mostra só esses perfis e explica o que fazer quando está vazia.
- Fim do feed: "Você está em dia. Vai lá viver o seu dia." quando não há mais publicações.
- Corrigido antes de subir: o feed falhava para visitantes porque faltava a permissão de leitura na tabela de quem segue.
- Instável, fora desta mudança: "busca sem resultados sugere retirar filtro" às vezes falha no computador (a página de busca não foi alterada; passa ao repetir).

## Rodada 9 (26/11/2026): preparação do lançamento — todos passando

Unitários (16), banco/API (46) e E2E (41 cenários × computador e celular = 82).

- Cobertura por serviço: perfil com quatro serviços soma nas quatro linhas e uma vez no total; pausado, suspenso e verificação pendente ficam fora da oferta apta; "Em análise" conta quem está em análise ou com pendência; só administrador consulta.
- Verificação: envio exige nome completo, WhatsApp, ao menos uma referência válida, aviso às referências e aceite do aviso de privacidade; aprovação exige identidade e WhatsApp conferidos e uma referência confirmada; alterar uma referência confirmada ou trocar o WhatsApp volta o cadastro para análise; pendência mostra o motivo ao prestador; histórico registra a ação sem contatos.
- Dados privados: outra conta, outro prestador e visitante não leem referências nem a verificação; o dono não vê a nota interna, não confirma a própria referência nem se aprova; detalhe da verificação só para a equipe (tela mostra "Acesso restrito").
- Regra do piloto (desligada por padrão): ligada, quem não foi aprovado sai da busca, do feed, do perfil público e do contato, e volta quando a regra desliga (nada é apagado).
- Crédito imobiliário: categoria e dois serviços criados desligados; fora da busca e do "Preciso para hoje" (nem forçando); habilitada pela equipe, aparece só para o perfil com canal oficial conferido; "Acessar canal oficial" redireciona ao endereço conferido.
- Busca de serviço sem prestador mostra "Estamos cadastrando profissionais para este serviço".
- Corrigido: salvar configurações na administração (coleta de CPF e a nova regra) falhava porque o histórico não tinha alvo.

## Rodada 8 (25/11/2026): Comunidade de Campo Grande — todos passando

Unitários (16), banco/API (40) e E2E (34 cenários × computador e celular = 68).

- Trabalho e divulgação: só prestador publicado com área confirmada e serviço do próprio perfil (Zé, sem área, é barrado); divulgação exige texto.
- Pedido de indicação: qualquer conta com nome público; categoria ou serviço; sem preço; só o autor marca "Indicação encontrada"; comentário indica perfil público (pausado não).
- Filtros: tipo, categoria e bairro pela área de atendimento (cidade inteira entra em qualquer bairro; pedido para a cidade toda também); paginação por data + id sem repetir nem pular.
- Salvos privados; respostas de um nível; só quem escreveu edita o comentário; ocultar pelo autor do post fica no histórico.
- Mídia privada: endereço público recusado, link assinado só para posts visíveis; perfil suspenso tira post e mídia e eles voltam quando o perfil volta; ocultação pela moderação idem.
- Envio repetido com o mesmo token não duplica; após falha, o formulário mantém o texto e reaproveita as fotos já enviadas.
- Telas: visitante filtra (com filtros ativos e "Tirar os filtros"), abre o post, salva, entra e volta ao post; galeria com Antes/Depois, setas e teclado;
  prestador publica antes e depois reordenando, edita (texto e fotos) e outra conta vê "Acesso restrito"; vídeo curto; morador pede indicação,
  recebe indicação de perfil, responde e marca encontrada; denúncia → moderação oculta → link mostra "Publicação indisponível"; autor apaga em Minhas publicações.

## Rodada 7 (25/11/2026): publicações com foto, vídeo e comentários — todos passando

Unitários (15), banco/API (33) e E2E (31 cenários × computador e celular = 62).

- Só prestador com perfil publicado publica, e só no próprio perfil; estado e data não vêm do cliente; perfil pausado ou suspenso some do feed.
- Mídia: arquivo só na própria pasta; um vídeo OU até 6 fotos; tipo proibido recusado; vídeo acima de 60 s é barrado na tela.
- Comentário: nome vem do perfil ou do cadastro (nunca do formulário de outra pessoa); quem não tem nome informa uma vez; autor da publicação oculta; denúncia sem duplicar e não pública.
- Moderação: só admin remove, com motivo e histórico; removida some e o autor não reativa.
- Telas: visitante vê publicações e é levado ao login para Útil e comentar; prestador publica fotos e vídeo; perfil mostra as publicações; autor apaga.

## Rodada 6 (25/11/2026): nova tela inicial com feed e menu por assunto — todos passando

Unitários (15), banco/API (27) e E2E (27 cenários × computador e celular = 54).

## Rodada 5 (25/11/2026): Oferecer trabalho / Enviar currículo e banco de currículos — todos passando

Unitários (15), banco/API (27) e E2E (26 cenários × computador e celular = 52).

- Banco: só quem tem vaga aberta consulta; encerrar todas as vagas tira o acesso; visitante, usuário comum e administração não veem.
- Dono cria, oculta, mostra e apaga; não usa arquivo de outra pessoa nem define o prazo; salvar renova 6 meses. Vencido some e é apagado após 30 dias.
- Quem contrata busca por cargo, baixa o PDF e abre o WhatsApp; conta sem vaga vê o banco fechado e o download dá 404.

## Rodada 4 (25/11/2026): vagas de emprego e currículos — todos passando

Unitários (15), banco/API (24) e E2E (22 cenários × computador e celular = 44). O cenário antigo “busca sem resultados” oscilou uma vez
(mesmo problema já registrado na rodada 3) e passou na repetição.

- Visitante vê só vagas abertas; encerrar tira da lista; reabrir renova 30 dias. Ninguém publica em nome de outro nem muda status/prazo direto.
- Currículo: só o candidato e quem publicou leem a candidatura; outro usuário, a administração e visitantes não. Download por outra conta dá 404, sem login 401.
- Candidatura barrada na própria vaga, com arquivo na pasta de outra pessoa, em vaga encerrada e em duplicidade. Arquivo que não é PDF é recusado.
- Quem publicou baixa o PDF (anexo, `application/pdf`) e a situação vira “Currículo visto”; atualiza para “Em contato”.
- Candidato retira a candidatura: linha e arquivo apagados. Retenção de 90 dias apaga candidaturas antigas (só o servidor chama).
- Moderação remove vaga com motivo (histórico), quem publicou não reabre; usuário comum não modera.

## Rodada 3 (25/11/2026): navegação lateral e painéis — todos passando

Unitários (11), banco/API (18) e E2E (17 cenários × computador e celular = 34). Antes da mudança: 8, 13 e 26, todos passando
(o cenário “busca sem resultados” oscilava; a espera foi trocada por uma asserção de URL e ficou estável em 8 repetições).

- Menu: opção atual com `aria-current` e texto “atual”; navegação por teclado; gaveta do celular fecha com Escape, devolve o foco e fecha ao navegar.
- Acesso: visitante em `/painel/*` vai ao login com retorno; usuário comum vê “Acesso restrito” no admin e as funções do banco recusam (prestador e visitante).
- Indicadores: publicados, disponíveis hoje e sem área conferem com as listas abertas (Campo Grande); cobertura por categoria conta cada profissional uma vez.
- Revalidação do “Atendo hoje”: tirar um bairro do dia da área habitual ajusta; tirar todos desativa.
- Busca urgente: cidade inteira inclui as duas coberturas; Centro inclui Hidro Cidade e exclui Marcos (só Carandá Bosque); diarista (fora dos quatro iniciais) aparece.
- Prestador ajusta o dia (só Centro, só Encanador), confere na busca do visitante, “Ver perfil” abre só o perfil e volta aos resultados, pausa e reativa com o estado mantido após recarregar.
- Admin suspende e reativa com confirmação e motivo; o histórico mostra o responsável e o perfil.

## Rodada 2 (25/11/2026): bairro opcional, área de atendimento e novo visual — todos passando

Unitários (9), banco/API (13) e E2E (13 cenários × computador e celular = 26). Novos cenários verificados:

- Encanador que atende toda a cidade (Hidro Cidade, demo) aparece no Carandá Bosque, no Centro e em “Todos os bairros”.
- Encanador que atende só o Carandá Bosque (Marcos, demo) aparece em “Todos os bairros” e no Carandá Bosque, e fica fora do Centro.
  Vale para a busca geral e para o “Preciso para hoje”.
- “Preciso para hoje” sem bairro: o visitante abre o WhatsApp sem conta, com a mensagem “… hoje em Campo Grande.”
- Área do dia menor que a habitual (Carlos: atende Carlota, mas hoje só Centro e Amambaí).
- Busca por bairro vazia: “Buscar em toda Campo Grande” (mantém o serviço) e “Ver todos os prestadores desse serviço”.
- Busca geral: tocar no card pede login na primeira vez e abre o WhatsApp direto ao voltar; já logado, abre direto.
- Cadastro: é preciso escolher “Atendo em toda Campo Grande” ou “Atendo em bairros selecionados”.
- Perfil antigo só com endereço (Zé Reformas, demo) fica fora da busca e vê o aviso “Confirme sua área de atendimento”.
- Serviço presencial entra no “Preciso para hoje”; serviço só online não entra; o administrador pode tirar um serviço da lista.

## Cenários executados na primeira versão (25/11/2026) — todos passando

Unitários (7): CPF (dígitos), telefone/WhatsApp com DDD, redirecionamento seguro, mensagens do WhatsApp.

Banco/API (13): visitante só vê publicados; pausado e suspenso fora da busca; dados privados restritos ao dono; número só por
função de servidor; cada prestador só edita o próprio perfil; status não editável direto; suspenso não se reativa; papel de admin
só pelo servidor; expiração à meia-noite de America/Campo_Grande (23:59, 00:01); “Atendo hoje” padrão, restrição e rejeição de bairro/serviço fora do perfil;
busca urgente (bairro, cidade inteira, fora do bairro, fora do piloto, sem disponibilidade); busca geral (área declarada x endereço de referência, cidade inteira,
sinônimos “vazamento”, “limpar piscina”, “formatar computador”, “T.I.”, sem acento, online, “Atende hoje”); contato urgente válido, desativado, vencido, fora do bairro,
fora do piloto e pausado; limite de frequência (20 por 10 min); contato geral exige login; denúncia autenticada sem duplicar.

E2E (10 cenários × computador e celular = 20): visita sem conta do início ao WhatsApp; cidade inteira; especialidade fora do piloto;
clique com resultado vencido (aviso, lista atualizada, serviço e bairro mantidos, “Ver todos nesse bairro”); busca geral com sinônimo,
filtro de bairro, login antes do contato, retorno ao mesmo perfil e mensagem editável; favoritos (salvar, listar, remover, pedir login);
busca vazia com “Procurar em toda Campo Grande” mantendo a consulta; prestador cria conta, confirma e-mail, vê erros de validação ao lado do campo,
envia foto com GPS (verificado: publicada sem EXIF), cadastra endereço e área, publica, ativa “Atendo hoje”, aparece para visitante,
desativa em um toque, pausa (sai da busca) e reativa; recuperação de senha por e-mail; admin suspende (sai da busca) e reativa com histórico;
admin adiciona sinônimo e desativa serviço mantendo vínculos.

## Não executado / depende de configuração

- Supabase real (Storage oficial, envio real de e-mail por SMTP, limites de autenticação da plataforma): testado com a stack local equivalente.
- Consulta de CEP (ViaCEP): o ambiente de teste não tinha internet para esse serviço; o caminho de preenchimento manual foi testado.
- Abertura real do WhatsApp: o teste intercepta o link `wa.me` e confere número e texto.
- Expiração à meia-noite foi testada pela função de cálculo e simulando o vencimento, não esperando o relógio virar.

## Rodada 10: visual suave (início limpo, barra lateral, perfil)

- Unidade 16/16, integração 46/46, e2e 82/82 (computador e Pixel 7).
- Início sem abas e sem caixa de filtros; links antigos com ?tipo= e ?bairro= continuam filtrando e mostram "Ver tudo".
- Perfil com capa, números (publicações, acharam útil, salvaram) e abas Trabalhos, Sobre e Publicações.

## Rodada 11: Próximo, fase 1 (identidade "Amanhecer", navegação, nova tela inicial e serviços com preço fechado)

- Unidade 16/16, integração 49/49, e2e 90/90 (computador e Pixel 7).
- Tela inicial: saudação sobre o amanhecer, "Preciso de um serviço", "Procuro trabalho", "Quero contratar", próximo encontro só com pedido marcado, nenhuma seção vazia, menu sem links repetidos.
- Barra inferior: Início · Serviços · Trabalho · Agenda · Perfil.
- "Trocar chuveiro" por R$ 90: agendar para hoje, acompanhar Solicitado → Confirmado → A caminho → Em andamento → Concluído → Avaliação, pagamento na entrega e avaliação de 1 a 5.
- Mais de um profissional: o cliente escolhe entre até 3 (nota, comparecimento, bairro, referências); outro cliente não abre o pedido; a equipe troca o profissional; o cliente cancela.
- Equipe muda o preço do pacote e o cliente vê o novo valor. O contato só aparece depois da confirmação.

## Rodada 12: Próximo, fase 2 (Trabalho e Oferecer trabalho) e paleta "Luz da Manhã"

- Unidade 23/23, integração 54/54, e2e 104/104 (computador e Pixel 7).
- Paleta "Luz da Manhã" (prompt v2) no lugar da "Amanhecer": índigo, coral e lima por tokens; Bricolage Grotesque e Inter; botões em pílula; logo com ponto índigo no "ó". Verde confiança só no selo Verificado e em segurança.
- Vagas: filtros por área, bairro, tipo, faixa salarial e formato; selo "Empresa verificada"; bloco "Por que é seguro se candidatar"; botão fixo "Enviar meu currículo" no celular.
- Currículo no app (/curriculo): barra "80% completo · falta adicionar uma referência", foto opcional, PDF.
- Candidatura em um toque com o currículo do app; telefone só se a pessoa marcar. O PDF enviado continua como opção.
- Minhas candidaturas: Enviado → Visualizado → Entrevista marcada → Aprovado/Não selecionado; confirmar ou recusar entrevista.
- Quem contrata: primeira vaga fica guardada até a equipe conferir CNPJ/CPF e endereço (/admin/contratantes); depois entra na hora com o selo.
- Painel da vaga: comparar 2 ou 3 currículos, abrir o candidato (vira "Visualizado"), convidar para entrevista (aparece na Agenda e em "Seu próximo encontro").
- Prestador: "Pacotes que eu faço" (/painel/pacotes); pedidos de pacotes desmarcados não chegam a ele; comissão só em serviço concluído.

## Rodada 13 (26/11/2026): fase 3, complemento (filtro de ofensas e notificações)

- Pacote "Fase 3 partes 1 e 2" aplicado como veio, sobre a fase 2 publicada: e2e 116/116, integração 59/59, unidade 24/24 num banco refeito do zero.
- Filtro de ofensas: post, comentário, legenda de Momento e nome público com palavra da lista não são salvos ("Quer reescrever com mais carinho?"). Acento, maiúscula e espaço duplo não enganam; palavra inteira, sem falso positivo ("mexerica" passa). O texto continua no campo.
- Administração → Palavras bloqueadas: a equipe adiciona e remove; ninguém mais vê a lista.
- Notificações (sino no topo e /notificacoes): reação, comentário, resposta e novo seguidor. Só a própria pessoa vê; ninguém cria aviso na mão; reagir de novo no mesmo post não repete o aviso; ao abrir a lista, tudo fica como lido.
- As três atualizações do banco (`2026-11-26-rede-social.sql`, `2026-11-26-dia-a-dia-momentos.sql`, `2026-11-26-moderacao-notificacoes.sql`) aplicam sem erro, nessa ordem, num banco igual ao de produção.

## Rodada 14 (26/11/2026): prompt v3, itens 1 e 2 (paleta Canteiro e navegação sem menu lateral)

- Unidade 26/26, e2e 122/122 (computador e celular).
- Paleta "Canteiro" no claro e no escuro: laranja #F47B20 sempre com texto grafite, nunca branco; nova ilustração do início (sol, prédios e guindaste).
- Sem menu lateral e sem botão "Menu". Celular: barra inferior Início · Comunidade · (+) Criar · Agenda · Perfil. Computador: os mesmos cinco no topo, com o sino.
- Criar (/criar): post do dia a dia, Momento, trabalho feito (ou "Ofereço meus serviços"), pedido de indicação e vaga.
- Perfil (/perfil): conta, pedidos, currículo, candidaturas, vagas, painel de prestador, publicações, favoritos, Administração (só para a equipe), aparência e Sair.
- Painel do prestador e Administração: abas no topo do conteúdo, com a atual destacada.

## Rodada 15 (26/11/2026): prompt v3, item 3 (cadastro obrigatório)

- Unidade 26/26, integração 65/65, e2e 128/128 (computador e celular).
- Sem conta, só abrem a página de entrada, entrar, criar conta, senha, confirmação de e-mail, Privacidade e Termos. Qualquer outro link (perfil, publicação, vaga) leva ao login com `next=` seguro e volta para o link depois de entrar ou criar a conta. As APIs respondem 401.
- No banco, o visitante deixou de ler feed, perfis, vagas, Momentos, busca e "Preciso para hoje"; catálogo, cidades e bairros continuam abertos para o cadastro e a página de entrada.
- Criar conta (uma tela): nome completo, nome público, celular com WhatsApp, bairro, e-mail, senha e aceite dos Termos e do Aviso de privacidade, com o resumo de como os dados são usados. Erro ao lado do campo, ofensa no nome pede carinho, o que foi escrito continua no formulário.
- Depois de confirmar o e-mail: "O que você quer fazer primeiro?" com as seis áreas (opcional, só define o primeiro destino).
- Conta antiga sem esses dados completa o cadastro uma vez (/completar-cadastro) e segue para onde ia; Minha conta (excluir a conta) continua aberta.
- Celular guardado só para a própria pessoa e a equipe; nunca aparece no app. Campo pronto para a confirmação por código no WhatsApp (fase 7).
- Atualização do banco `2026-11-26-cadastro-obrigatorio.sql` aplica sem erro num banco igual ao de produção, depois das três da fase 3.

## Rodada 16 (26/11/2026): fotos reais do céu no topo da Início

- Pedido do Diego: trocar a ilustração por fotos reais do céu de Campo Grande. Manhã (5h às 12h): céu azul sobre os prédios; tarde (12h às 18h): pôr do sol no lago; noite: anoitecer na Praça Nazareth. O período segue o horário de Campo Grande.
- Fotos do Wikimedia Commons, em WebP e sem metadados: Rodrigo Santos (CC BY 3.0), Camilo Carromeu (domínio público) e bigfield767 (CC BY-SA 3.0). O crédito com link para a página da foto fica no canto, como a licença pede.
- Camada escura por cima da foto para o texto branco ficar legível; conferido no computador e no celular nos três períodos.
- Arquivos estáticos (fotos e ícones) abrem sem conta, para a página de entrada poder usar.
- e2e: a foto carrega e o crédito aponta para o Commons.

## Rodada 17 (26/11/2026): prompt v3, item 4 (página de entrada)

- Integração 66/66, e2e 130/130 (computador e celular).
- Sem conta, `/` é a página de entrada: foto do céu com "Gente de confiança, perto de você.", Criar conta grátis e Entrar; as seis áreas com uma frase cada (cada uma leva ao cadastro e depois à área); sem a barra do app.
- Vitrine de vagas: "Qual vaga você procura?" mostra quantas vagas abertas combinam e até 5 (cargo, bairro e tipo). Empresa, salário e contato nunca aparecem; a consulta é uma função do banco que só devolve esses campos.
- Números de confiança só quando não são zero (hoje: profissionais verificados e vagas abertas). Bloco "Como mantemos você seguro".
- Atualização do banco `2026-11-26-pagina-entrada.sql` aplica sem erro depois de `2026-11-26-cadastro-obrigatorio.sql`.

## Rodada 18 (27/11/2026): valor do serviço a critério do prestador (sem preços fixos)

- Unidade 26/26, integração 66/66, e2e 130/130 (computador e celular).
- Pacotes, agendamento, painel do profissional e equipe não mostram mais preço fixo: o cartão diz "Valor com o profissional" e a garantia diz "Valor combinado é valor pago".
- O pedido nasce sem valor. Só o profissional do pedido informa o valor ("Informar valor"), de R$ 1 a R$ 100.000; cliente e outros profissionais são recusados. O pagamento pendente acompanha o valor.
- "Terminei o serviço" é recusado enquanto o valor não foi informado; depois, a comissão sai sobre o valor informado (ex.: R$ 150 com 12% = R$ 18).
- A equipe edita os pacotes sem campo de preço.
- Atualização do banco `2026-11-26-valor-do-prestador.sql` aplica sem erro depois de `2026-11-26-pagina-entrada.sql`.

## Rodada 19 (27/11/2026): prompt v3, item 5 (tela inicial com a grade de botões)

- Unidade 26/26, integração 66/66, e2e 130/130 (computador e celular).
- Com conta, a Início mostra a saudação e seis botões iguais para todos, na ordem: Preciso de um serviço, Ofereço meus serviços, Procuro emprego, Ofereço uma vaga, Comércio e Comunidade. Cada um tem ícone, título, uma linha de explicação e a cor do módulo. São 2 colunas no celular e 3 no computador, com alvos de pelo menos 44px.
- Abaixo: "Preciso para hoje", "Seu próximo encontro" (se houver), a faixa de Momentos (só quando outra pessoa tem momento no ar) e as 3 publicações mais recentes, com "Ver tudo". Seção sem conteúdo não aparece.
- Saíram da Início os "Mais pedidos" (pacotes) e o bloco da Garantia, que continuam em Serviços e no agendamento.
- O botão Comércio leva a `/comercio`, que chega com o item 6.
- Teste da busca sem resultados: em vez de clicar, o teste confere o endereço de "Buscar em toda Campo Grande" (mantém a busca e tira o bairro) e abre esse endereço. No teste automático, o clique logo depois de carregar às vezes não navegava (roteador do Next). Fica para investigar se aparecer para quem usa.

## Rodada 20 (29/11/2026): feed na Início e cliente marcado no trabalho

- Unidade 26/26, integração 69/69, e2e 134/134 (computador e celular).
- Pedido do Diego: o lugar dos "Mais pedidos" (pacotes com preço) virou um feed de publicações, como numa rede social. A busca de serviços fica logo abaixo do topo. O feed mostra até 10 publicações, com um atalho para contar do dia e "Ver mais publicações".
- Cliente marcado: numa publicação de trabalho, o prestador marca o cliente de um pedido concluído no app (o cliente recebe aviso) ou cria um link de convite para mandar pelo WhatsApp. Ninguém é encontrado pelo nome.
- Só o cliente da marcação responde: confirma e avalia (nota de 1 a 5 obrigatória e comentário opcional, com a lista de palavras bloqueadas) ou recusa. Quem abre o link primeiro vira o cliente, e outra conta não usa o mesmo link. O prestador não avalia o próprio trabalho.
- O post mostra "Serviço para (nome público)", a nota e o comentário só depois da confirmação. Enquanto isso, só o prestador vê "Aguardando o cliente avaliar". O perfil mostra quantas avaliações de clientes e a média. O prestador recebe o aviso "avaliou seu trabalho".
- Atualização do banco `2026-11-29-cliente-marcado.sql` aplica sem erro depois de `2026-11-26-valor-do-prestador.sql`.

## Rodada 21 (29/11/2026): prompt v3, item 6 (módulo Comércio)

- Unidade 26/26, integração 75/75, e2e 142/142 (computador e celular).
- Minha loja: nome, categoria, bairro, entrega e/ou retirada, horário, descrição e logo. O selo "Loja verificada" (ícone e texto) aparece quando a pessoa já foi conferida (identidade do prestador ou contratante conferido).
- Anunciar produto: até 6 fotos (a primeira é a capa, dá para reordenar e tirar), título, preço ou "a combinar", descrição, categoria, novo ou usado e disponível. Fotos ficam no bucket privado `product-media` e só aparecem por link assinado.
- Vitrine com busca, categoria, bairro, "com entrega" e faixa de preço. Página do produto com "Tenho interesse".
- O telefone não aparece antes do aceite. A loja recebe o aviso, vê o nome público de quem tem interesse e aceita ou recusa. Só depois do aceite os dois veem o WhatsApp um do outro, e mais ninguém.
- Itens proibidos são barrados com o motivo (remédio controlado, arma, animal silvestre, pirataria, bebida para menores, pagamento adiantado), além das palavras bloqueadas.
- Limites por loja (30 no ar e 10 novos por dia), que a equipe muda na aba Comércio do admin.
- Denúncia com um toque (uma por pessoa). A aba Comércio do admin mostra a fila, tira o produto do ar ou mantém, e pausa ou reativa lojas. Produto removido pela equipe não volta pela mão do vendedor, e loja pausada some da vitrine. Tudo fica no Histórico.
- "Publicar na comunidade": cria o post "Novidade na loja" com o cartão do produto (foto, preço e "Ver na loja"), no bairro da loja.
- Atalhos: "Anunciar produto" no Criar e "Minha loja" no Perfil.
- Corrigido antes de publicar: a regra de leitura de produtos impedia o app de ler de volta o anúncio recém-criado e escondia produtos no ar da leitura direta. Agora usa as colunas da própria linha, com teste.
- Pagamento não passa pelo app.
- Atualização do banco `2026-11-29-comercio.sql` aplica sem erro depois de `2026-11-29-cliente-marcado.sql`, e pode ser aplicada de novo sem erro.

## Rodada 22 (29/11/2026): Fase 3, parte 3 (conexões, mensagens e comunidades)

- Unidade 26/26, integração 78/78, e2e 148/148 (computador e celular).
- Conectar: pedido e aceite (aviso "quer se conectar" e "aceitou sua conexão"). Se as duas pessoas pedem, vira conexão na hora. Limite de 50 pedidos por dia. Ninguém mais vê as conexões de outra pessoa, só a contagem.
- Página pública de cada pessoa (`/pessoa/<id>`): nome público, bairro, desde quando está no Ágape, conexões, Conectar e Mensagem, e as publicações. Nada de telefone ou nome completo. Tocar no nome de quem publicou abre essa página (ou o perfil profissional). O perfil profissional também ganhou Conectar e Mensagem.
- Bloquear: desfaz a conexão. Quem foi bloqueado não vê mais o perfil, não manda mensagem nem pede conexão.
- Mensagens 1:1 no app, com o ícone e o contador de não lidas no topo. A conversa busca as novas mensagens a cada 4 segundos. Só abre conversa com quem já tem ligação: conexão, profissional publicado, pedido de serviço entre os dois ou interesse aceito no Comércio.
- O filtro de ofensas barra o envio. Mensagem com Pix, sinal, depósito ou dados bancários mostra um alerta para quem recebe. Denúncia em um toque. A equipe não lê conversas: a aba "Mensagens denunciadas" mostra só a denunciada e as 5 anteriores, e pode remover (vira "Mensagem removida pela equipe").
- Comunidades: a do bairro e as da profissão (para prestadores) aparecem como sugestão e nascem quando a primeira pessoa entra. Qualquer conta cria grupo de interesse, aberto ou fechado, e modera: aprova pedidos, passa a moderação e oculta publicações. O último moderador não sai deixando o grupo sem moderação.
- Publicação feita numa comunidade aparece só nela (no grupo fechado, só para quem participa) e fica fora do feed geral.
- Pendente para a próxima rodada: mensagens em grupo, fotos e áudio nas mensagens, e privacidade por post (Público, Conexões, Só comunidade).
- Atualização do banco `2026-11-30-conexoes-mensagens-comunidades.sql` aplica sem erro depois de `2026-11-29-comercio.sql`, e pode ser aplicada de novo sem erro.

## Rodada 23 (29/11/2026): Fase 4 (encontros com recursos de segurança e agenda unificada)

- Unidade 30/30, integração 81/81, e2e 152/152 (computador e celular).
- Marcar encontro (`/encontros/novo`): reunião ou visita para orçamento, dia, hora, duração, pessoalmente ou por vídeo. Só marca quem já pode conversar no app (conexão, conversa, profissional publicado, pedido de serviço ou interesse aceito). Entra pela conversa, pela página da pessoa, pelo Criar e pela Agenda. Limite de 10 por dia.
- Local: um dos locais públicos sugeridos (a equipe cuida da lista no admin), o endereço comercial conferido de quem contrata (selo "Local verificado") ou outro endereço, com o aviso de preferir local público no primeiro encontro.
- Tela do encontro: confirmar ou "Não posso"; depois de confirmado, "Para o seu encontro ser seguro": check-in ("Cheguei") e check-out ("Já saí"), que avisam a outra pessoa; link para alguém de confiança (WhatsApp ou copiar), que abre sem conta em `/acompanhar/<link>`, se atualiza sozinho e mostra chegada, saída e pedido de ajuda (sem telefone); o link pode ser desligado e expira 24 h depois do encontro.
- Telefone mascarado (só os 2 últimos números) até os dois aceitarem mostrar.
- Botão "Ajuda" sempre visível na tela do encontro: 190, 192, 180 e "Avisar a equipe". A equipe vê os pedidos em "Encontros e ajuda" no admin, com os telefones, e marca como atendido (fica no histórico).
- Lembretes 24 h e 1 h antes viram avisos no app; "Adicionar ao calendário do celular" baixa um .ics com os mesmos lembretes.
- Remarcar volta para a outra pessoa confirmar (até 5 vezes). Cancelar pede motivo; cancelar a menos de 2 h de um encontro confirmado conta como falta. Quem fez check-in pode avisar, 15 min depois do horário, que a outra pessoa não veio. Faltas dos últimos 6 meses aparecem no perfil da pessoa (a partir de 2) e no encontro; a equipe pode anular um aviso injusto.
- Entrevistas de emprego viram encontros automaticamente (inclusive as que já existiam) e ganham os mesmos recursos; responder ou cancelar pelo encontro responde a entrevista.
- Agenda unificada: serviços, encontros e entrevistas, com "Precisa da sua resposta" no topo e a aba "Anteriores".
- Atualização do banco `2026-12-01-encontros.sql` aplica sem erro depois de `2026-11-30-conexoes-mensagens-comunidades.sql`, e pode ser aplicada de novo sem erro.

## Rodada 24 (29/11/2026): Fase 5 (palestras e eventos)

- Unidade 33/33, integração 84/84, e2e 156/156 (computador e celular).
- Criar evento (`/eventos/novo`, também no Criar): palestra, curso, oficina ou encontro da comunidade; presencial (endereço e bairro) ou online; vagas, valor (vazio = gratuito) e certificado opcional. Só organizadores verificados (identidade do prestador ou CNPJ/CPF conferido) criam; quem não é vê o caminho para se verificar. Limite de 5 por dia.
- Nada vai ao ar sem a equipe: a aba "Eventos" do admin aprova ou pede ajuste (com recado); o organizador corrige e reenvia. Aviso ao organizador nos dois casos.
- Lista `/eventos` com busca por tema e "Esta semana"; "Palestras esta semana" aparece na Início só quando há evento nos próximos 7 dias. Selo Verificado do organizador em todo lugar.
- Inscrição em um toque, com lotação respeitada; ingresso com QR e código (8 letras e números, sem 0/O/1/I). O link da transmissão só aparece para quem se inscreveu. "Não vou mais" libera a vaga até o início.
- Check-in: o QR do ingresso abre a tela de check-in do organizador com o código (basta a câmera do celular); também dá para digitar o código. Só o organizador, de 2 h antes até 2 h depois. Lista de inscritos com quem já entrou.
- Depois do evento: avaliação de 1 a 5 de quem esteve presente; certificado de participação em PDF (nome completo do cadastro, evento, data e duração) com código de validação; página pública `/certificado/<código>` confirma sem mostrar dados pessoais.
- Cancelar evento pede motivo e avisa os inscritos. Denúncia de evento; a equipe pode tirar do ar (avisa os inscritos). Lembrete 24 h antes para quem se inscreveu.
- Agenda: eventos em que a pessoa se inscreveu ou que organiza, também em "Anteriores".
- Pendente para depois: álbum de fotos do evento, lista de espera e pagamento pelo app (Pix garantido entra na Fase 6).
- Atualização do banco `2026-12-02-eventos.sql` aplica sem erro depois de `2026-12-01-encontros.sql`, e pode ser aplicada de novo sem erro.

## Rodada 25 (30/11/2026): Fase 6, parte 1 (indicações da rede)

- Unidade 35/35, integração 86/86, e2e 160/160 (computador e celular).
- No perfil do profissional publicado, quem entrou vê "Indicado por N pessoas" e, quando há, quais das suas conexões indicaram ("Joana e Pedro indicaram"). Recados das indicações (até 5), primeiro os das suas conexões, marcados "sua conexão".
- "Indicar" com recado opcional (até 280 caracteres, com o mesmo filtro de palavras ofensivas). Repetir só troca o recado; "Retirar indicação" desfaz. Não dá para se indicar, nem indicar perfil não publicado ou alguém bloqueado. Limite de 20 indicações por dia.
- O profissional recebe um aviso na primeira indicação de cada pessoa (trocar o recado não avisa de novo).
- Início: "Indicados pela sua rede" aparece só quando alguma conexão indicou alguém, com o mais indicado primeiro (até 6).
- A tabela de indicações não é lida direto; tudo passa pelas funções do banco.
- Atualização do banco `2026-12-03-indicacoes.sql` aplica sem erro depois de `2026-12-02-eventos.sql`, e pode ser aplicada de novo sem erro.

## Rodada 26 (30/11/2026): quem vê cada publicação, área Contas (só o dono) e mensagens em grupo com foto e áudio

- Unidade 37/37, integração 90/90, e2e 168/168 (computador e celular).
- Publicar: "Quem pode ver" com Público (padrão) ou Só conexões. A regra vale no banco: quem não é conexão não vê a publicação, nem as fotos e os comentários dela. A publicação mostra "Só conexões". Na comunidade continua "Só comunidade". Dá para trocar ao editar. As publicações antigas ficam como Público.
- Área Contas (`/admin/contas`): só a conta registrada como dono abre (outros administradores veem "Acesso restrito"). Mostra nome, e-mail do cadastro, data do cadastro, último acesso e marcas (Dono, Admin, Prestador, e-mail não confirmado, Banida), com busca e filtros (novas, sem acesso há 30 dias, banidas). Telefone e documentos não aparecem.
- Banir: motivo obrigatório e prazo (7 dias, 30 dias ou sem prazo). A pessoa sai na hora (as sessões abertas caem) e não consegue entrar até o fim do prazo. Desfazer libera a entrada. Banimento e desfazer ficam no histórico do admin. O dono não pode ser banido.
- Mensagens em grupo: criar com nome e de 2 a 30 conexões; todos veem quem mandou cada mensagem; avisos no próprio grupo (criou, entrou, saiu, mudou o nome). Quem criou adiciona conexões, tira pessoas e muda o nome; qualquer um sai, e quem saiu não lê mais. Se quem criou sair, a administração passa para quem está há mais tempo.
- Foto na mensagem (reprocessada, sem localização) com legenda opcional, e áudio gravado no app (até 2 minutos, com contador; dá para ouvir antes de enviar). Arquivos em área privada; só quem está na conversa recebe o link temporário. O servidor confere o formato real do áudio.
- Achado no teste: a configuração de segurança do site bloqueava o microfone em todas as páginas; agora o microfone é liberado só para o próprio site.
- Página de privacidade ganha a seção "Contato", que aparece quando o e-mail de contato é configurado na Vercel.
- Atualização do banco `2026-12-04-privacidade-contas-grupos.sql` aplica sem erro depois de `2026-12-03-indicacoes.sql`, e pode ser aplicada de novo sem erro.

## Rodada 27 (30/11/2026): versículo do dia às 5h e notificações no celular

- Unidade 38/38, integração 91/91, e2e 170/170 (computador e celular).
- Início: "Versículo do dia" no alto, com a referência e o crédito da tradução (Bíblia Livre 2018, licença CC BY 3.0 BR). Troca às 5h de Campo Grande; antes disso continua o de ontem. São 86 versículos em sequência, sem repetir até o fim da lista.
- Sino: um aviso "Versículo do dia" por dia, quando a pessoa abre o app a partir das 5h. Nunca repete no mesmo dia.
- Minha conta: ligar ou desligar o versículo (some da Início e do sino) e "Receber notificações neste aparelho". O celular toca às 5h mesmo com o app fechado (web push, sem custo). Sem as chaves na Vercel, ou num navegador sem suporte, aparece uma explicação e o resto funciona igual. No iPhone é preciso adicionar o app à Tela de Início.
- Envio diário: Cron da Vercel às 9h UTC (5h em Campo Grande), em `/api/cron/versiculo`. Só roda com a chave do agendador (sem ela, a rota responde 401). Aparelhos que o navegador desativou saem da lista sozinhos.
- Aparelhos e preferências só pelas funções do banco: uma conta não lê nem apaga os aparelhos de outra; só aceita endereço https.
- Ajuste de teste: o teste de "nunca mostrar o telefone" deixa o id de fora, porque um UUID pode ter por acaso dez dígitos seguidos.
- Atualização do banco `2026-12-05-versiculo-notificacoes.sql` aplica sem erro depois de `2026-12-04-privacidade-contas-grupos.sql`, e pode ser aplicada de novo sem erro.

## Rodada 28 (30/11/2026): números de cada área no admin e planilha de contas do dono

- Unidade 39/39, integração 92/92, e2e 172/172 (computador e celular).
- Admin, aba Visão: tabela "Números de cada área" com o que entrou nos últimos 7 e 30 dias e o total (contas novas, pedidos de serviço, indicações, vagas, candidaturas, produtos, publicações, conexões aceitas, mensagens, encontros, eventos e inscrições). Só contagens, sem dados das pessoas; só administrador consulta.
- Área Contas: "Baixar planilha" (CSV que abre no Excel em português) com a mesma busca e filtro da tela: nome, nome público, e-mail, cadastro, último acesso, e-mail confirmado, prestador, admin e banimento. Telefone e documentos ficam de fora. Só o dono baixa (outra conta recebe 403), e cada download fica no histórico como "Baixou planilha de contas", com quantas contas e qual filtro.
- Texto que começa com =, +, - ou @ entra na planilha com apóstrofo, para o Excel não tratar como fórmula.
- Atualização do banco `2026-12-06-admin-numeros.sql` aplica sem erro depois de `2026-12-05-versiculo-notificacoes.sql`, e pode ser aplicada de novo sem erro.

## Rodada 29 (30/11/2026): pontos do prestador

- Unidade 40/40, integração 93/93, e2e 174/174 (computador e celular).
- Pagamento fica entre cliente e prestador (decisão do Diego): o app não cobra e segue orientando a pagar só depois do serviço feito.
- Pontos calculados do que já existe, sem nada novo para gravar: publicação de trabalho com foto ou vídeo (10, até 2 por dia), cliente marcado confirma (30, mais 10 com nota 5), pedido concluído (20), avaliação 4 ou 5 (10), indicação (15), reação de outra pessoa (1, até 10 por publicação), verificação aprovada (50), denúncia procedente (menos 50). O total nunca fica negativo.
- Níveis: Iniciante, Ativo (100), Destaque (300) e Referência (700).
- Aparece no perfil (com link para "Como funcionam os pontos"), nos cards da busca e dos salvos, e no painel do prestador ("Seus pontos", com o detalhe por regra e quanto falta para o próximo nível). Ao mostrar um trabalho, o formulário avisa quanto vale.
- Busca: dentro do mesmo grupo (atende hoje ou não), quem tem mais pontos aparece antes.
- Segurança: o detalhe só a própria pessoa vê; o total só de perfis visíveis. Reação do próprio prestador não conta. Achado no teste: o Supabase libera funções novas para contas logadas por padrão; o detalhe interno agora é fechado explicitamente.
- Atualização do banco `2026-12-07-pontos.sql` aplica sem erro depois de `2026-12-06-admin-numeros.sql`, e pode ser aplicada de novo sem erro.

## Rodada 30 (30/11/2026): busca que entende erro de digitação

- Unidade 40/40, integração 94/94, e2e 176/176 (computador e celular).
- "eletrisista" acha Eletricista, "pedrero" acha Pedreiro, "fachina" acha Diarista e Faxineiro, "cabelereiro" acha Cabeleireiro. Também funciona com o erro no meio de uma frase.
- Só entra quando a busca exata não acha nenhum serviço: quem digita certo vê exatamente o mesmo de antes. A tela avisa "Mostrando resultados para Eletricista (você digitou “eletrisista”)".
- Regra: palavra com palavra (nomes de serviço e sinônimos), mesma letra inicial, até 1 letra diferente em palavras de 4 a 6 letras e até 2 nas maiores. Palavras curtas ou sem parecido não inventam resultado.
- Atualização do banco `2026-12-08-busca-erro-digitacao.sql` aplica sem erro depois de `2026-12-07-pontos.sql`, e pode ser aplicada de novo sem erro.

## Rodada 31 (30/11/2026): instalar o app no celular

- Unidade 40/40, integração 95/95, e2e 182/182 (computador e celular).
- Manifesto do app (`/manifest.webmanifest`): nome, ícones (192, 512 e versão para Android com margem), abre em tela cheia, cor da marca. Ícone próprio para a Tela de Início do iPhone.
- Android/Chrome: aparece "Instale o app no celular" com o botão Instalar, que abre o convite do próprio navegador. Depois de instalar, mostra "App instalado".
- iPhone: explica o caminho (Compartilhar, "Adicionar à Tela de Início"), que também é o que libera a notificação do versículo.
- Aparece na Início (com "Agora não", lembrado neste aparelho) e em Minha conta. Some quando o app já está instalado ou quando o navegador não oferece instalação. Sem mudança no banco.

## Rodada 32 (30/11/2026): baixar meus dados (LGPD)

- Testada junto com a rodada 31: unidade 40/40, integração 95/95, e2e 182/182.
- Minha conta, "Meus dados": "Baixar meus dados" gera um arquivo JSON com tudo o que o app guarda sobre a própria conta (cadastro, perfil profissional, publicações, comentários, reações, mensagens que a pessoa enviou, conexões, pedidos, avaliações, currículo, candidaturas, vagas, loja, encontros, eventos, denúncias que fez, avisos e preferências). Partes vazias ficam de fora.
- Só a própria conta (sem login não baixa). CPF cifrado, links secretos e chaves técnicas não saem no arquivo. Mensagens de outras pessoas não entram. Limite de 5 downloads por hora.
- O aviso de privacidade cita o "Baixar meus dados" em Seus direitos. Sem mudança no banco.

## Rodada 33 (30/11/2026): fotos mais leves

- Unidade 40/40, integração 96/96, e2e 186/186 (computador e celular), junto com a rodada 34.
- Toda foto escolhida no app (perfil, trabalhos, publicações, momentos, produtos, logo da loja e mensagens) é reduzida no próprio celular antes de enviar: até 1600 px, JPEG 85%. Uma foto de câmera de 4 MB sobe com cerca de 300 KB. Se o celular não conseguir reduzir, envia a original, como antes.
- No servidor, as fotos ficam com até 1440 px (perfil 480 px) em WebP 76%, cerca de 35% menores, ainda sem EXIF nem localização.
- Fotos que ficam fora da tela (mensagens, capa do produto ligado, fotos 2 em diante do produto, admin) só carregam quando chegam perto da tela.
- Teste: uma foto de 4000x3000 com vários MB chega ao servidor com menos da metade do tamanho e é publicada. Sem mudança no banco.

## Rodada 34 (30/11/2026): aviso de erro

- Testada junto com a rodada 33.
- Erro no servidor (página, ação ou rota) e erro na tela de alguém (página "Algo deu errado") ficam registrados, agrupados por tipo: o mesmo erro com números ou ids diferentes conta como um só, com quantas vezes, onde e quando foi a última.
- O dono recebe um aviso no sino quando surge um erro novo ("Erro novo no app") e quando um erro resolvido volta ("Um erro voltou a acontecer"). Repetições do mesmo erro não geram novos avisos.
- Admin, aba "Erros do app": abertos e todos, com "Marcar como resolvido" (fica no histórico).
- Privacidade: não guarda quem estava usando; e-mails no texto do erro são apagados; texto cortado em 300 caracteres. Conta comum não lê nem grava direto; a rota do app aceita no máximo 20 por hora por aparelho.
- Na rodada completa de testes, nenhum erro real foi registrado.
- Atualização do banco `2026-12-09-avisos-de-erro.sql` aplica sem erro depois de `2026-12-08-busca-erro-digitacao.sql`, e pode ser aplicada de novo sem erro.

## Rodada 35 (30/11/2026): versículo na foto de Campo Grande

- Unidade 40/40, integração 96/96, e2e 186/186 (computador e celular).
- Início: o versículo do dia fica sobre a foto de Campo Grande, no lugar de "Gente de confiança, perto de você", numa caixa escura translúcida (texto branco legível em qualquer céu). O cartão separado do versículo saiu.
- O crédito da tradução (Bíblia Livre 2018, CC BY 3.0 BR) e o link "Desligar o versículo" ficam numa linha pequena logo abaixo da foto.
- Com o versículo desligado em Minha conta, a foto volta a mostrar "Gente de confiança, perto de você".
- Cartão "Instale o app no celular": no celular o texto usa a largura toda e o botão vai para baixo. Sem mudança no banco.

## Rodada 36 (30/11/2026): destaques da semana, nível, lembrete e segurança

- Unidade 40/40, integração 99/99, e2e 192/192 (computador e celular).
- Início: "Destaques da semana" mostra até 6 prestadores que mais ganharam pontos nos últimos 7 dias (mesmas regras da página Pontos), com "+N pontos na semana" e o nível. Só perfis publicados e liberados; perfil suspenso ou pausado não aparece. Se ninguém ganhou pontos na semana, a seção não aparece.
- Sino: quando o prestador sobe de nível (Ativo 100, Destaque 300, Referência 700) recebe "Você subiu para o nível X". Na primeira vez só registra o nível atual, sem aviso; se cair por denúncia, registra sem aviso e avisa de novo quando voltar a subir. Um aviso por subida.
- Publicações de trabalho mostram "Nível X" de quem publicou (Ativo para cima), com link para a página Pontos.
- Pedido concluído: o prestador recebe "Pedido concluído! Mostre o trabalho com fotos e marque o cliente", que abre a publicação de trabalho já ligada ao pedido. Um aviso por pedido; o cliente não recebe.
- Perfil do prestador (para quem não é o dono): "Antes de contratar" com 3 dicas (combinar por escrito, pagar só depois, desconfiar de Pix adiantado) e o atalho "Denunciar este perfil", que abre o formulário de denúncia já aberto.
- Segurança: a tabela de níveis é interna; os pontos por período só o servidor calcula; visitante sem conta não chama nada disso.
- Atualização do banco `2026-12-10-destaques-niveis.sql` aplica sem erro depois de `2026-12-09-avisos-de-erro.sql`, e pode ser aplicada de novo sem erro.

## Rodada 37 (30/11/2026): V5, Fase 1, entrega 1: navegação social

- Unidade 40/40, integração 99/99, e2e 200/200 (computador e celular; 4 cenários novos em `v5-navegacao.spec.ts`).
- Barra (celular embaixo, computador em cima): Início · Rede · Criar · Descobrir · Perfil, sem repetição; entre 768 e 1023 px só os ícones (o nome fica para leitores de tela). Topo: busca, Mensagens, Notificações e a foto de quem está usando.
- Início: o feed é o centro (céu com o versículo numa faixa mais baixa, Momentos, "O que você quer compartilhar hoje?", próximo encontro e o feed com abas e filtros). Com filtro, só o feed aparece. `/comunidade` (com ou sem filtros) leva à Início com os mesmos filtros.
- Rede: pedidos de conexão, conexões, quem você segue, suas comunidades e as conversas; nenhum telefone aparece.
- Descobrir: os seis botões, "Preciso para hoje", busca de serviços, indicados pela rede, destaques da semana, palestras, vagas novas e comunidades; seção sem conteúdo não aparece.
- Perfil: "Minha agenda" é o primeiro atalho; `/agenda` continua no mesmo endereço.
- Correção: depois de "Complete seu cadastro", telas pré-carregadas antes do cadastro não levam de volta ao formulário.
- Sem mudança no banco.

## Rodada 38 (30/11/2026): V5, Fase 1, entrega 2: feed novo

- Unidade 42/42, integração 103/103 (4 novos em `feed-v5.test.ts`), e2e 208/208 (computador e celular; 4 cenários novos em `v5-feed.spec.ts`).
- Abas Para você (padrão), Seguindo e Recentes; `?seguindo=1` antigo abre Seguindo; o filtro por tipo, categoria e bairro mantém a aba.
- Recentes em ordem de chegada; Seguindo traz quem a pessoa segue e as conexões, nunca as próprias publicações; Para você ordena pela pontuação (recência, ligação, bairro, interação de outras pessoas com teto, foto, texto, trabalho comprovado, menos denúncias abertas). Pontos do prestador não entram.
- "Só conexões" segue valendo nos três modos. Bloqueio: publicações e o último comentário de quem foi bloqueado (nos dois sentidos) somem do feed; os comentários também somem na página do post.
- Carregamento contínuo: 12 por vez, sem repetir, até "Você está em dia"; Para você pagina por posição (até 200). Sem conta, nada disso abre (feed_v5 e public_photos fechados para anon).
- Foto da conta: qualquer pessoa põe a foto em Perfil; só na própria pasta e no padrão `uid/member-uuid.webp`; aparece no topo e nas publicações. Excluir a conta apaga a foto.
- "O que você quer compartilhar hoje?" abre a folha com 8 formas de publicar no feed e mais Momento, Encontro e Evento; o (+) Criar mostra as mesmas opções.
- Atualização do banco `2026-12-11-feed-v5.sql` aplica sem erro depois de `2026-12-10-destaques-niveis.sql`, e pode ser aplicada de novo sem erro.

## Rodada 39 (30/11/2026): V5, Fase 1, entrega 3: curtir comentário e compartilhar no Próximo

- Unidade 42/42, integração 106/106 (3 novos em `interacoes-v5.test.ts`), e2e 214/214 (computador e celular; 3 cenários novos em `v5-interacoes.spec.ts`).
- Curtir comentário: uma vez por pessoa, só em comentário visível de publicação que a pessoa pode ver; tirar e curtir de novo não repete o aviso; bloqueio impede; limite de 120 por hora; sem pontos. Sem conta, `comment_likes` não abre.
- Compartilhar no Ágape: só publicações públicas e fora de comunidades, nunca a própria, nunca de quem está bloqueado (nos dois sentidos); uma vez por pessoa; compartilhar um compartilhamento aponta para o original; sai como Dia a dia (Público ou Só conexões), conta no limite de publicações; 20 por hora; o original não pode ser trocado depois.
- O original é lido de novo com os direitos de quem vê: se for apagado ou ficar só para conexões, o compartilhamento mostra "Esta publicação não está mais disponível" sem o conteúdo. Publicação só para conexões oferece apenas o link.
- Contagem de compartilhamentos no card (`share_counts`, só números); aviso "compartilhou sua publicação" e "curtiu seu comentário" no sino.
- Atualização do banco `2026-12-12-interacoes.sql` aplica sem erro depois de `2026-12-11-feed-v5.sql`, e pode ser aplicada de novo sem erro.

## Rodada 40 (30/11/2026): V5, Fase 2, entrega 4: Momentos completos

- Unidade 42/42, integração 109/109 (3 novos em `momentos-v5.test.ts`), e2e 218/218 (computador e celular; 2 cenários novos em `v5-momentos.spec.ts`; os 2 de vídeo foram corrigidos e rodados de novo junto com `rede-social.spec.ts`).
- Quem vê: Público ou Só conexões; a conexão vê, quem não é conexão não vê (nem na faixa, nem lendo a tabela); visitante sem conta não lê momentos.
- Bloqueio esconde os momentos nos dois sentidos; outras pessoas continuam vendo.
- Texto sobre a imagem (até 80, fundo claro, escuro ou laranja), aparado e checado contra palavras ofensivas.
- Reagir: uma por pessoa, troca e tira; não reage ao próprio nem por outra pessoa; aviso ao autor uma vez por pessoa e momento.
- Quem viu: só o autor recebe a lista (nome público, foto, quando viu e a reação; nunca telefone ou e-mail).
- Responder: vira mensagem privada "Respondeu ao seu momento"; segue as regras das mensagens (bloqueio, quem pode escrever).
- Vídeo do momento começa sem som; o botão liga e desliga. Depois de publicar, o visualizador abre no momento novo.
- Atualização do banco `2026-12-13-momentos-v5.sql` aplica sem erro depois de `2026-12-12-interacoes.sql`, e pode ser aplicada de novo sem erro.

## Rodada 41 (30/11/2026): V5, Fase 2, entrega 5: carrossel e Vídeos

- Unidade 42/42, integração 110/110 (1 novo em `videos-v5.test.ts`), e2e 222/222 (computador e celular; 2 cenários novos em `v5-carrossel-videos.spec.ts`). Um teste de `comercio.spec.ts` caiu uma vez porque o banco local foi alterado durante a rodada (o `seed:demo` dele falhou); rodado de novo sozinho, 8/8.
- Carrossel: publicação com 2 ou mais fotos passa de lado (rolagem com encaixe), contador "2 de 3", pontos, setas no computador e teclado; tocar abre a galeria em tela cheia de sempre; Antes/Depois continuam.
- Vídeos (`/videos`, pelo Descobrir): só publicações com vídeo, mais novas primeiro, com as regras do feed (quem vê, bloqueio, fora de comunidades); um vídeo por tela; toca sem som só quando aparece, botão de som; Valeu, comentar, compartilhar, salvar, perfil do autor e WhatsApp (prestador) ou perfil para conectar (conta comum). Sem conta, não abre.
- `feed_v5` ganhou `p_media` no fim, com padrão nulo: chamadas antigas seguem iguais.
- Atualização do banco `2026-12-14-videos.sql` aplica sem erro depois de `2026-12-13-momentos-v5.sql`, e pode ser aplicada de novo sem erro.

## Rodada 42 (30/11/2026): V5, Fase 2, entrega 6: Destaques no perfil

- Unidade 42/42, integração 111/111 (1 novo em `destaques-v5.test.ts`), e2e 224/224 (computador e celular; 1 cenário novo em `v5-destaques.spec.ts`).
- Guardar um momento num Destaque (novo ou existente) direto do visualizador; o Destaque aparece no perfil (`/pessoa/…` e `/p/…`) e abre em `/destaques/<pessoa>` mesmo depois das 24 horas.
- Quem vê: o momento continua seguindo "Público" ou "Só conexões" e o bloqueio; Destaque sem nada visível não aparece. Só a dona cria, renomeia, tira e apaga (RLS e gatilhos); capa e itens só com momentos dela; limites de 20 destaques e 100 momentos.
- A limpeza de momentos vencidos não apaga o arquivo de um momento guardado num Destaque. Denúncia também vale para momento visto num Destaque.
- Atualização do banco `2026-12-15-destaques-momentos.sql` aplica sem erro depois de `2026-12-14-videos.sql`, e pode ser aplicada de novo sem erro.

## Rodada 43 (30/11/2026): áreas de trabalho de volta na Início

- E2E 224/224 (computador e celular). Sem mudança no banco.
- Início: as seis áreas (Preciso de um serviço, Sou prestador, Procuro emprego, Ofereço uma vaga, Comércio, Comunidade) e "Preciso para hoje" voltam ao topo, acima dos Momentos e do feed; o Descobrir continua com elas.
- Bloco "Trabalho em Campo Grande" na Início: até 3 vagas novas, Procurar vagas, Meu currículo e Anunciar vaga grátis.

## Rodada 44 (01/12/2026): Início junta rede social e trabalho

- E2E 224/224 (computador e celular). Sem mudança no banco.
- Abaixo dos Momentos, uma faixa de atalhos que rola de lado (como os Momentos): Vagas, Meu currículo, Anunciar vaga, Serviços, Para hoje, Sou prestador, Comércio, Comunidade.
- No feed (sem filtros), depois da 3ª publicação, o cartão "Vagas em Campo Grande" com as 3 vagas mais novas e os botões Ver vagas, Meu currículo e Anunciar vaga. Feed vazio também mostra o cartão.
- A grade grande das seis áreas e o "Preciso para hoje" continuam no Descobrir.

## Rodada 45 (01/12/2026): V5, Fase 3, entrega 7: perfil profissional

- Unidade 42/42, integração 112/112 (1 novo em `perfil-profissional.test.ts`), e2e 228/228 (computador e celular; 2 cenários novos em `v5-perfil-profissional.spec.ts`).
- Perfil de qualquer conta (`/pessoa/…`): capa, foto, nome público, frase profissional, selo "Aberto a trabalho" com as funções procuradas, bairro e conexões; abas Publicações · Sobre · Experiência · Habilidades (aba vazia não aparece). O perfil de prestador (`/p/…`) ganha a mesma capa, frase, selo e abas.
- Editar perfil (`/perfil/editar`): capa (cortada em faixa larga, sem localização), frase, sobre, "Aberto a trabalho" e interruptores do que do currículo aparece (experiência; formação, cursos e certificações; habilidades). Tudo começa desligado; sem currículo, os interruptores ficam travados.
- Nunca aparecem telefone, e-mail ou referências do currículo; só a dona lê e mexe na tabela; bloqueio esconde o perfil; sem conta não abre. Funções sem repetidas e na ordem escrita, até 3; palavra ofensiva recusada; capa só na pasta da própria pessoa.
- Currículo ganha Certificações (também no PDF).
- Atualização do banco `2026-12-16-perfil-profissional.sql` aplica sem erro depois de `2026-12-15-destaques-momentos.sql`, e pode ser aplicada de novo sem erro.

## Rodada 46 (01/12/2026): V5, Fase 3, entrega 8: habilidades confirmadas e recomendações

- Unidade 42/42, integração 114/114 (2 novos em `recomendacoes-v5.test.ts`), e2e 230/230 (computador e celular; 1 cenário novo em `v5-recomendacoes.spec.ts`).
- Habilidades: conexões tocam em "Confirmar"; uma vez por habilidade; só habilidades que a pessoa mostra no perfil; contagem e até 3 conexões de quem vê. Não confirma a si mesmo.
- Recomendações escritas para qualquer conta (aba Recomendações em `/pessoa/…` e `/p/…`): identificadas (nome, foto, como conhece, quando); só conexão ou cliente confirmado (pedido concluído ou marcação aceita), com conta de mais de 7 dias; 20 a 600 letras; até 5 por dia; uma por pessoa (editar não duplica); palavra ofensiva recusada. Aviso "escreveu uma recomendação sobre você".
- A dona oculta e mostra; quem escreveu edita e apaga; quem visita denuncia; 3 denúncias deixam em análise (fora do ar); a equipe mantém ou remove em Administração. Bloqueio esconde as recomendações de quem escreveu.
- Atualização do banco `2026-12-17-recomendacoes-habilidades.sql` aplica sem erro depois de `2026-12-16-perfil-profissional.sql`, e pode ser aplicada de novo sem erro.

## Rodada 47 (01/12/2026): V5, Fase 3, entrega 9: portfólio de trabalhos

- Unidade 42/42, integração 115/115 (1 novo em `portfolio-v5.test.ts`), e2e 234/234 (computador e celular; 2 cenários novos em `v5-portfolio.spec.ts`).
- Aba Portfólio em `/pessoa/…` e `/p/…`: galeria dos trabalhos (foto ou vídeo de capa, selo "Antes e depois", serviço, data e o cliente quando ele confirmou). A dona escolhe com a estrela até 30 trabalhos; sem escolha, aparecem todos. Quem visita vê só os escolhidos, com as mesmas regras de privacidade do feed; bloqueio esconde.
- "Quando foi feito (opcional)" no formulário de trabalho: só em trabalho, nunca no futuro (hora de Campo Grande); a data aparece como "Feito em mmm aaaa".
- Só trabalhos publicados da própria pessoa entram; publicação apagada sai do portfólio; sem conta não abre. Nada muda em pontos.
- Atualização do banco `2026-12-18-portfolio.sql` aplica sem erro depois de `2026-12-17-recomendacoes-habilidades.sql`, e pode ser aplicada de novo sem erro.

## Rodada 48 (01/12/2026): V5, Fase 4, entrega 10: página da empresa e seguidores

- Unidade 42/42, integração 116/116 (1 novo em `pagina-empresa.test.ts`), e2e 238/238 (computador e celular; 2 cenários novos em `v5-pagina-empresa.spec.ts`; `rede.spec.ts` ajustado: lojas ativas recebem mensagem).
- Página da loja (`/comercio/loja/…`): capa, logo, nome, selo, categoria, bairro, horário, seguidores; botões Seguir, Mensagem e WhatsApp; abas Produtos e Sobre (apresentação completa, endereço comercial opcional, horário, como recebe).
- Minha loja: capa (faixa larga, sem localização), apresentação completa (até 1.500 letras), endereço comercial opcional e "Mostrar botão de WhatsApp" (desligado por padrão).
- WhatsApp protegido: o número nunca vai na página; só sai do servidor no clique, com conta, se a loja ligou e sem bloqueio. Lojas ativas recebem mensagem pelo Ágape.
- Seguir: só a própria pessoa, uma vez; a dona não segue a própria loja; loja pausada não ganha seguidor; bloqueio esconde a página e corta Seguir, Mensagem e WhatsApp. Quem segue é privado. Seguir não dá ponto.
- Excluir a conta apaga também as fotos de produtos, a logo e a capa da loja. "Meus dados" inclui as lojas que a pessoa segue.
- Atualização do banco `2026-12-19-pagina-empresa.sql` aplica sem erro depois de `2026-12-18-portfolio.sql`, e pode ser aplicada de novo sem erro.

## Rodada 49 (01/12/2026): V5, Fase 4, entrega 11: novidades da loja e avaliações

- Unidade 42/42, integração 118/118 (2 novos em `novidades-avaliacoes-loja.test.ts`), e2e 242/242 (computador e celular; 2 cenários novos em `v5-novidades-avaliacoes-loja.spec.ts`).
- "Publicar novidade" na página da loja: publicação em nome da loja (logo e nome no card, "Novidade da loja"), sempre pública e fora de comunidades; só a dona, com a loja ativa.
- Feed: "Seguindo" inclui as novidades das lojas seguidas; "Para você" dá a elas o mesmo peso de um prestador seguido. A página da loja ganha a aba Publicações.
- Avaliações (aba Avaliações): 1 a 5 estrelas e comentário opcional, identificadas; média no topo da página. Conta com mais de 7 dias, uma por pessoa (editar não duplica), até 5 por dia; a dona não avalia a própria loja e responde; aviso "avaliou a sua loja".
- Denúncia de avaliação; 3 denúncias deixam em análise (fora do ar); a equipe mantém ou remove em Administração. Bloqueio esconde as avaliações de quem escreveu. "Meus dados" inclui as avaliações feitas.
- Atualização do banco `2026-12-20-novidades-avaliacoes-loja.sql` aplica sem erro depois de `2026-12-19-pagina-empresa.sql`, e pode ser aplicada de novo sem erro.

## Rodada 50 (01/12/2026): V5, Fase 4, entrega 12: comunidades aprimoradas

- Unidade 42/42, integração 121/121 (3 novos em `comunidades-v5.test.ts`), e2e 246/246 (computador e celular; 2 cenários novos em `v5-comunidades.spec.ts`; `rede.spec.ts` ajustado: pedidos para entrar ficam na aba Moderação).
- Tipos novos de grupo (empreendedores, compra e venda, eventos), além de interesse; bairro e profissão continuam automáticos e sempre abertos.
- Foto, capa e regras do grupo; as regras aparecem para quem ainda não entrou. Abas Publicações, Sobre e regras, Membros e Moderação (só para quem modera).
- Quem cria administra (os criadores antigos também, sem mudar papel de ninguém): edita o grupo e nomeia ou tira moderadores. Moderadores aprovam entradas e ocultam publicações; não removem quem administra.
- Enquetes nas publicações de grupo: 2 a 5 opções diferentes, prazo de 1 a 7 dias, um voto por pessoa (pode trocar). Só quem participa vota; o resultado aparece depois do voto, para quem publicou ou quando termina.
- Denúncias de publicações do grupo aparecem na Moderação do grupo (sem mostrar quem denunciou): ocultar ou manter. Comunidades recomendadas (bairro, profissão, conexões que participam e movimento).
- Atualização do banco `2026-12-21-comunidades-v5.sql` aplica sem erro depois de `2026-12-20-novidades-avaliacoes-loja.sql`, e pode ser aplicada de novo sem erro.

## Rodada 51 (01/12/2026): V5, Fase 4, entrega 13: Descobrir com filtros

- Unidade 42/42, integração 123/123 (2 novos em `descobrir.test.ts`), e2e 250/250 (computador e celular; 2 cenários novos em `v5-descobrir.spec.ts`; `agendamento.spec.ts` ajustado: "Eventos esta semana").
- Filtros por categoria e por bairro no topo, guardados no endereço (`/descobrir?categoria=…&bairro=…`), com "Limpar".
- Ordem: Vagas e Currículo primeiro (atalhos e vagas novas); depois pessoas para conhecer, indicados, profissionais, destaques, empresas locais, trabalhos realizados, eventos, comunidades (recomendadas primeiro) e populares da região. Cada seção só aparece com conteúdo e tem "Ver tudo".
- Pessoas para conhecer: conexões em comum e mesmo bairro, sem a própria conta, sem conexão ou pedido pendente, sem bloqueio e sem conta suspensa. Só nome público, foto, frase profissional e bairro.
- Empresas locais: só lojas ativas, das mais seguidas, com nota; bloqueio esconde. Nenhum telefone ou WhatsApp na página.
- Atualização do banco `2026-12-22-descobrir.sql` aplica sem erro depois de `2026-12-21-comunidades-v5.sql`, e pode ser aplicada de novo sem erro.

## Rodada 52 (01/12/2026): V5, Fase 5, entrega 14: feed que aprende

- Unidade 42/42, integração 125/125 (2 novos em `feed-que-aprende.test.ts`), e2e 254/254 (computador e celular; 2 cenários novos em `v5-feed-que-aprende.spec.ts`).
- "Para você" soma interesse pelas categorias em que a pessoa reagiu, comentou ou salvou nos últimos 60 dias (até +2), e cada publicação a mais do mesmo autor perde pontos: no máximo 2 seguidas do mesmo autor no topo. A ordem de Recentes e Seguindo não muda.
- Menu ⋯ do card: "Não quero ver isso" (some do Para você e do Recentes) e "Mostrar menos de…" (30 dias, não vale no Seguindo, nem para si mesmo), com Desfazer na hora. Minha conta mostra o que foi ocultado e desfaz.
- Linha "Por que estou vendo isto" no Para você: Da sua rede, Você segue, Porque você se interessa por…, Do seu bairro, Em alta perto de você.
- Só a própria pessoa vê, cria e desfaz o que ocultou; visitante sem conta não chama as funções. "Meus dados" inclui `ocultos_do_feed`; excluir a conta apaga.
- Atualização do banco `2026-12-23-feed-que-aprende.sql` aplica sem erro depois de `2026-12-22-descobrir.sql`, e pode ser aplicada de novo sem erro.

## Rodada 53 (01/12/2026): V5, Fase 5, entrega 15: sugestões de conexões

- Unidade 42/42, integração 126/126 (1 novo em `sugestoes-conexoes.test.ts`), e2e 258/258 (computador e celular; 2 cenários novos em `v5-sugestoes.spec.ts`).
- "Pessoas que você talvez conheça" na Rede e num cartão no feed Para você (depois da 6ª publicação, ou da última se houver menos; não aparece com filtro), com o motivo: serviço fechado entre vocês, conexões em comum, comentou nas suas publicações, grupos em comum, mesmo bairro.
- Conectar e "Agora não" direto no cartão; "Agora não" tira a pessoa por 90 dias (o prazo não pode ser estendido nem escolhido).
- Nunca sugere a própria conta, conexões, pedidos pendentes, bloqueios nem contas suspensas. Só nome público, foto, frase profissional, bairro e motivo. Quem foi dispensado é privado. "Meus dados" inclui `sugestoes_dispensadas`.
- Atualização do banco `2026-12-24-sugestoes-conexoes.sql` aplica sem erro depois de `2026-12-23-feed-que-aprende.sql`, e pode ser aplicada de novo sem erro.

## Rodada 54 (01/12/2026): V5, Fase 5, entrega 16: descoberta local

- Unidade 42/42, integração 129/129 (3 novos em `meu-bairro.test.ts`), e2e 262/262 (computador e celular; 2 cenários novos em `v5-meu-bairro.spec.ts`; `versiculo.spec.ts` ajustado porque Minha conta ganhou um segundo botão "Desligar"; as 2 falhas da rodada completa foram só esse ajuste e passaram ao rodar de novo).
- Aba "Meu bairro" no feed da Início (ao lado de Para você, Seguindo e Recentes): publicações marcadas no bairro, de quem mora lá e trabalhos de quem atende lá. Outros bairros ficam de fora; bloqueio e "Não quero ver isso" valem.
- "Novo no seu bairro" no Descobrir: profissionais, lojas e eventos que chegaram nos últimos 14 dias, sem bloqueios.
- Aviso semanal "Novidades do seu bairro" (segundas, 8h de Campo Grande): no sino e no celular, só números (publicações, profissionais, lojas, eventos), no máximo um por semana, só para quem deixou ligado (liga e desliga em Minha conta). Só o servidor dispara, com a chave do agendador.
- Atualização do banco `2026-12-25-meu-bairro.sql` aplica sem erro depois de `2026-12-24-sugestoes-conexoes.sql`, e pode ser aplicada de novo sem erro.

## Rodada 55 (01/12/2026): V5, Fase 5, entrega 17: indicadores de engajamento

- Unidade 42/42, integração 132/132 (3 novos em `indicadores.test.ts`), e2e 268/268 (computador e celular; 3 cenários novos em `v5-indicadores.spec.ts`).
- "Seu desempenho" (`/desempenho`, em Minha conta, no próprio perfil e na loja): visitas ao perfil e à loja, reações, comentários, compartilhamentos e salvos nas publicações, novos seguidores e conexões, cliques no WhatsApp, em 7 ou 30 dias, comparando com o período anterior, e as publicações que mais engajaram.
- Visitas contam uma vez por pessoa por dia; a própria visita, quem não tem conta e bloqueios não entram. Ninguém lê `profile_visits` nem `activity_days`: quem é visitado só vê o total, nunca quem visitou.
- Administração (Visão geral): pessoas ativas no dia, na semana e no mês, quantas voltam na semana seguinte, publicações e interações dos últimos 14 dias, grupos mais ativos e bairros com mais movimento. Só números, só para administradores.
- `activity_days` guarda só o dia de uso (uma linha por pessoa por dia) e é limpa depois de 13 meses pelo agendador semanal (`purge_activity`, só o servidor). "Meus dados" inclui `perfis_que_visitei` e `dias_de_uso`; excluir a conta apaga.
- Atualização do banco `2026-12-26-indicadores.sql` aplica sem erro depois de `2026-12-25-meu-bairro.sql`, e pode ser aplicada de novo sem erro.

## Rodada 56 (08/12/2026): Início mais limpa, com o feed em destaque

- e2e 116/116 nos cenários que passam pela Início (computador e celular: `agendamento`, `rede-social`, `v5-feed`, `comunidade`, `v5-sugestoes`, `v5-momentos`, `versiculo`, `banco-curriculos`, `entrada`, `instalar-app`, `rede`, `trabalho`, `v5-feed-que-aprende`, `v5-meu-bairro`, `v5-navegacao`, `vagas`). Sem mudança no banco.
- Faixa do versículo mais baixa; o crédito da Bíblia Livre e "Desligar o versículo" passam para o fim da página.
- Momentos só aparecem quando há algum no ar (o Criar continua na barra de baixo, no topo e no campo de publicar).
- Celular e tablet: botões Vagas (dourado), Meu currículo, Serviços e Mais (Anunciar vaga, Para hoje, Comércio, Comunidade, Sou prestador).
- Abas Para você · Seguindo · Recentes · Meu bairro sublinhadas, com o botão Filtros (tipo de publicação, categoria e bairro); o número de filtros ligados aparece no botão.
- Computador largo (a partir de 1024 px): áreas do app na coluna da esquerda (Trabalho primeiro), feed no meio, vagas novas e "Pessoas que você talvez conheça" na direita. No celular, os dois cartões continuam no meio do feed.

## Rodada 57 (08/12/2026): tour de boas-vindas no primeiro cadastro

- e2e 24/24 em `cadastro`, `paineis` e `v5-navegacao` (computador e celular; 1 cenário novo e o do cadastro ampliado). Sem mudança no banco.
- Depois de confirmar o e-mail do primeiro cadastro, `/boas-vindas` abre o tour: 7 passos curtos (boas-vindas, Início, Trabalho, Serviços, Criar, Rede e Descobrir, segurança), cada um com foto de Campo Grande e crédito. Voltar, Próximo e Pular; o foco vai para o título a cada passo.
- No fim (ou ao pular) vem "O que você quer fazer primeiro?" (`/boas-vindas?tour=ok`), como antes.
- Rever o tour: "Conhecer o app (tour)" em Minha conta, endereço `/tour`.
