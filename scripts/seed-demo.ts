// Carrega perfis FICTÍCIOS de demonstração (separados dos dados de lançamento).
// Uso: npm run seed:demo  (lê .env.local; exige SUPABASE_SERVICE_ROLE_KEY)
// Recria do zero todos os usuários do domínio de demonstração.
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

try { process.loadEnvFile('.env.local'); } catch { /* usa variáveis do ambiente */ }
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url || !key) throw new Error('Configure NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY');
const sb = createClient(url, key, { auth: { persistSession: false } });
const demo = JSON.parse(fs.readFileSync('supabase/demo/providers.json', 'utf8'));
const email = (local: string) => `${local}@${demo.emailDomain}`;
const verif = JSON.parse(fs.readFileSync('supabase/demo/verificacao.json', 'utf8')).profiles as Record<string, {
  status: string; legal: string; company?: boolean; responsible?: string; experience?: number; identity?: boolean; contact?: boolean;
  refs?: string[]; pending?: string;
  channel?: { institution_name: string; role: string; linked_institution?: string; official_url: string; checked?: boolean };
}>;

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  return data;
}

async function avatar(name: string, color: string) {
  const initials = name.replace(/\(demo\)/, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${color}"/>
    <text x="200" y="245" font-size="150" font-family="Arial, sans-serif" font-weight="bold" fill="#fff" text-anchor="middle">${initials}</text></svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 80 }).toBuffer();
}

/** Foto de trabalho fictícia (gradiente com legenda), para o feed da tela inicial. */
async function workPhoto(label: string, a: string, b: string, h = 600) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="800" height="${h}" fill="url(#g)"/>
    <text x="40" y="${h - 40}" font-size="40" font-family="Arial, sans-serif" font-weight="bold" fill="#fff">${label}</text></svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 75 }).toBuffer();
}

async function main() {
  // remove demo anterior
  const { data: list } = await sb.auth.admin.listUsers({ perPage: 1000 });
  for (const u of list.users.filter((u) => u.email?.endsWith(`@${demo.emailDomain}`))) await sb.auth.admin.deleteUser(u.id);

  const city = await must(sb.from('cities').select('id, timezone').eq('slug', 'campo-grande-ms').single(), 'cidade');
  const nbs = await must(sb.from('neighborhoods').select('id, slug').eq('city_id', city.id), 'bairros');
  // Cadastro completo (nome, celular, bairro e aceites), como no formulário de criar conta.
  let seq = 0;
  const create = async (local: string) => {
    seq++;
    const pub = demo.memberNames?.[local] ?? demo.providers.find((x: { key: string }) => `prestador-${x.key}` === local)?.name ?? `Pessoa ${local}`;
    const cadastro = { nome_completo: `${pub} Demonstração`.slice(0, 100), nome_publico: pub.slice(0, 60), celular: `6798${String(seq).padStart(7, '0')}`, bairro: nbs[seq % nbs.length].id };
    const u = (await must(sb.auth.admin.createUser({ email: email(local), password: demo.password, email_confirm: true }), `criar ${local}`)).user!;
    await must(sb.rpc('save_signup', { p_user: u.id, p_full_name: cadastro.nome_completo, p_public_name: cadastro.nome_publico, p_phone: cadastro.celular, p_neighborhood: cadastro.bairro, p_terms: true, p_goal: null }), `cadastro ${local}`);
    return u;
  };

  const adminUser = await create(demo.admin.email);
  await must(sb.from('user_roles').insert({ user_id: adminUser.id, role: 'admin' }), 'papel admin');
  // Na demonstração, o admin também é o dono (área Contas). Em produção o dono entra só pelo SQL.
  await must(sb.from('app_owners').insert({ user_id: adminUser.id }), 'dono');
  for (const c of demo.clients) await create(c.email);

  const svcs = await must(sb.from('services').select('id, slug'), 'serviços');
  const nb = (s: string) => { const r = nbs.find((n) => n.slug === s); if (!r) throw new Error(`bairro ${s}`); return r.id; };
  const sv = (s: string) => { const r = svcs.find((n) => n.slug === s); if (!r) throw new Error(`serviço ${s}`); return r.id; };
  const { data: expires } = await sb.rpc('availability_expiry', { p_timezone: city.timezone });

  let i = 0;
  for (const p of demo.providers) {
    i++;
    const u = await create(`prestador-${p.key}`);
    const photoPath = `${u.id}/profile-demo.webp`;
    await sb.storage.from('profile-photos').upload(photoPath, await avatar(p.name, p.color), { contentType: 'image/webp', upsert: true });
    await must(sb.from('provider_profiles').insert({
      id: u.id, slug: `${p.key}-demo`, display_name: p.name, bio: p.bio, photo_path: photoPath,
      main_service_id: sv(p.main), city_id: city.id, serves_whole_city: !!p.wholeCity, serves_online: !!p.online,
      status: 'draft', draft_step: 3,
    }), `perfil ${p.key}`);
    await must(sb.from('provider_services').insert(p.services.map((s: string) => ({ provider_id: u.id, service_id: sv(s) }))), 'serviços');
    if (p.areas) await must(sb.from('provider_areas').insert(p.areas.map((a: string) => ({ provider_id: u.id, neighborhood_id: nb(a) }))), 'áreas');
    const n = String(i).padStart(4, '0');
    await must(sb.from('provider_private').insert({
      provider_id: u.id, phone: `6790000${n}`, whatsapp: `6790000${n}`,
      ref_cep: '79002000', ref_street: 'Rua Fictícia', ref_number: String(100 + i), ref_neighborhood: p.ref, ref_city: 'Campo Grande', ref_uf: 'MS',
    }), 'privado');
    for (const [k, label] of (p.work ?? []).entries()) {
      const path = `${u.id}/work-demo-${k}.webp`;
      await sb.storage.from('profile-photos').upload(path, await workPhoto(label, p.color, '#4b5752'), { contentType: 'image/webp', upsert: true });
      await must(sb.from('provider_work_photos').insert({ provider_id: u.id, path, sort: k }), 'foto de trabalho');
    }
    await must(sb.from('provider_profiles').update({ status: p.status ?? 'published', published_at: new Date().toISOString() }).eq('id', u.id), 'status');
    const v = verif[p.key];
    if (v) {
      const now = new Date().toISOString();
      for (const [k, result] of (v.refs ?? []).entries()) {
        await must(sb.from('provider_references').insert({
          provider_id: u.id, position: k + 1, name: `Cliente ${k + 1} de ${p.name}`, contact: `679999${n}${k}`.slice(0, 11),
          service: p.services[0], period: '2025', result, checked_at: result === 'a_conferir' ? null : now, checked_by: result === 'a_conferir' ? null : adminUser.id,
        }), 'referência');
      }
      if (v.channel) {
        await must(sb.from('provider_official_channel').insert({
          provider_id: u.id, institution_name: v.channel.institution_name, role: v.channel.role, linked_institution: v.channel.linked_institution ?? null,
          official_url: v.channel.official_url, checked_at: v.channel.checked ? now : null, checked_by: v.channel.checked ? adminUser.id : null,
        }), 'canal oficial');
      }
      await must(sb.from('provider_verification').update({
        status: v.status, legal_name: v.legal, is_company: !!v.company, company_name: v.company ? v.legal : null, responsible_name: v.responsible ?? null,
        experience_years: v.experience ?? null, refs_consent: true, privacy_ack: true, submitted_at: now,
        identity_checked_at: v.identity ? now : null, identity_checked_by: v.identity ? adminUser.id : null,
        contact_checked_at: v.contact ? now : null, contact_checked_by: v.contact ? adminUser.id : null,
        pending_reason: v.pending ?? null, decided_at: ['aprovado', 'pendencia'].includes(v.status) ? now : null,
      }).eq('provider_id', u.id), 'verificação');
    }
    if (p.today && (p.status ?? 'published') === 'published') {
      const inPerson = p.services.map(sv);
      await must(sb.from('availability_today').insert({
        provider_id: u.id, city_id: city.id, whole_city: !!p.today.wholeCity, service_ids: inPerson,
        neighborhood_ids: (p.today.neighborhoods ?? []).map(nb), expires_at: expires,
      }), 'disponibilidade');
    }
    console.log(`✓ ${p.name}`);
  }

  // Publicações de demonstração (mais antiga primeiro), com comentários e "Útil".
  const userBy = new Map((await sb.auth.admin.listUsers({ perPage: 1000 })).data.users.map((u) => [u.email!.split('@')[0], u.id]));
  for (const [local, name] of Object.entries(demo.memberNames ?? {})) {
    if (!userBy.has(local)) continue; // criada mais adiante (ex.: lojista)
    await must(sb.from('member_names').upsert({ user_id: userBy.get(local)!, name }), 'nome');
  }
  const svc = async (slug: string) => (await must(sb.from('services').select('id').eq('slug', slug).single(), 'serviço')).id as number;
  const cat = async (slug: string) => (await must(sb.from('service_categories').select('id').eq('slug', slug).single(), 'categoria')).id as number;
  for (const po of demo.posts ?? []) {
    const authorId = userBy.get(po.author)!;
    const key = String(po.author).replace(/^prestador-/, '');
    const color = demo.providers.find((x: { key: string }) => x.key === key)?.color ?? '#b98a6a';
    const post = await must(sb.from('posts').insert({
      author_id: authorId, kind: po.kind, body: po.body, price_label: po.price ?? null,
      service_id: po.service ? await svc(po.service) : null, category_id: po.category ? await cat(po.category) : null,
      neighborhood_id: po.neighborhood ? nb(po.neighborhood) : null,
    }).select('id').single(), 'publicação');
    for (const [k, [label, tag]] of (po.photos ?? []).entries()) {
      const path = `${authorId}/post-demo-${post.id.slice(0, 8)}-${k}.webp`;
      await sb.storage.from('post-media').upload(path, await workPhoto(label, color, '#4b5752'), { contentType: 'image/webp', upsert: true });
      await must(sb.from('post_media').insert({ post_id: post.id, kind: 'foto', path, sort: k, label: tag }), 'mídia');
    }
    for (const c of po.comments ?? []) {
      await must(sb.from('post_comments').insert({
        post_id: post.id, author_id: userBy.get(c.by)!, body: c.body, provider_id: c.provider ? userBy.get(`prestador-${c.provider}`)! : null,
      }), 'comentário');
    }
    for (const u of po.useful ?? []) await must(sb.from('post_reactions').insert({ post_id: post.id, user_id: userBy.get(u)! }), 'útil');
    // Cliente marcado que já confirmou e avaliou o trabalho.
    if (po.clientReview) {
      await must(sb.from('post_client_tags').insert({
        post_id: post.id, provider_id: authorId, client_id: userBy.get(po.clientReview.by)!, status: 'confirmado',
        rating: po.clientReview.rating, comment: po.clientReview.comment, answered_at: new Date().toISOString(),
      }), 'cliente marcado');
    }
    console.log(`✓ publicação (${po.kind}) de ${po.author}`);
  }

  // Vagas de demonstração (publicadas por uma conta "empresa" fictícia).
  const empresa = await create('empresa');
  // A empresa de demonstração já foi conferida pela equipe (CNPJ fictício com dígitos válidos).
  await must(sb.from('employer_verifications').insert({
    user_id: empresa.id, kind: 'cnpj', cnpj: '11222333000181', legal_name: 'Empresa Exemplo Ltda (demo)',
    address_line: 'Rua 14 de Julho, 2000, sala 5', neighborhood_id: nb('centro'), status: 'verificado', checked_at: new Date().toISOString(),
  }), 'verificação da empresa');
  // Pessoa que ainda vai contratar pela primeira vez (sem verificação).
  await create('contratante');
  for (const j of demo.jobs ?? []) {
    await must(sb.from('jobs').insert({
      poster_id: empresa.id, city_id: city.id, title: j.title, company_name: j.company, description: j.description,
      requirements: j.requirements ?? null, employment_type: j.type, work_mode: j.mode,
      neighborhood_id: j.neighborhood ? nb(j.neighborhood) : null, salary_text: j.salary ?? null, openings: j.openings ?? 1,
      area: j.area ?? null, salary_min: j.salary_min ?? null, salary_max: j.salary_max ?? null, schedule_text: j.schedule ?? null,
    }), `vaga ${j.title}`);
    console.log(`✓ vaga ${j.title}`);
  }

  // Comércio: lojas de demonstração com produtos e fotos (a da empresa tem o selo, porque a empresa foi conferida).
  const lojista = await create('lojista');
  const owners = new Map<string, string>([['lojista', lojista.id], ['empresa', empresa.id]]);
  for (const sh of demo.shops ?? []) {
    const ownerId = owners.get(sh.owner)!;
    const shop = await must(sb.from('shops').insert({
      owner_id: ownerId, slug: sh.slug, name: sh.name, category: sh.category, neighborhood_id: nb(sh.neighborhood),
      delivery: sh.delivery, pickup: sh.pickup, hours: sh.hours, about: sh.about,
      about_long: sh.aboutLong ?? null, whatsapp_open: !!sh.whatsappOpen,
    }).select('id').single(), `loja ${sh.name}`);
    // Página da empresa (V5, Fase 4): quem já segue a loja.
    for (const f of sh.followers ?? []) await must(sb.from('shop_follows').insert({ shop_id: shop.id, user_id: userBy.get(f)! }), 'seguidor da loja');
    // Novidade em nome da loja e avaliações de clientes.
    if (sh.news) {
      await must(sb.from('posts').insert({ author_id: ownerId, kind: 'dia_a_dia', body: sh.news, shop_id: shop.id, neighborhood_id: nb(sh.neighborhood) }), 'novidade da loja');
    }
    for (const r of sh.reviews ?? []) {
      await must(sb.from('shop_reviews').insert({ shop_id: shop.id, author_id: userBy.get(r.by)!, rating: r.rating, body: r.body }), 'avaliação da loja');
    }
    const bySlug = new Map<string, string>();
    for (const pr of sh.products) {
      const prod = await must(sb.from('products').insert({
        shop_id: shop.id, title: pr.title, price_cents: pr.price, description: pr.description, category: pr.category, condition: pr.condition,
      }).select('id').single(), `produto ${pr.title}`);
      bySlug.set(pr.slug, prod.id);
      for (const [k, label] of (pr.photos as string[]).entries()) {
        const path = `${ownerId}/product-demo-${prod.id.slice(0, 8)}-${k}.webp`;
        await sb.storage.from('product-media').upload(path, await workPhoto(label, sh.color, '#3b3f3a', 800), { contentType: 'image/webp', upsert: true });
        await must(sb.from('product_media').insert({ product_id: prod.id, path, sort: k }), 'foto do produto');
      }
    }
    if (sh.share) {
      const pr = sh.products.find((x: { slug: string }) => x.slug === sh.share);
      await must(sb.from('posts').insert({
        author_id: ownerId, kind: 'dia_a_dia', product_id: bySlug.get(sh.share), neighborhood_id: nb(sh.neighborhood),
        body: `Novidade na loja ${sh.name}: ${pr.title}. Veja no Comércio do Próximo.`,
      }), 'novidade na loja');
    }
    console.log(`✓ loja ${sh.name}`);
  }

  // Rede: uma conexão, uma conversa e duas comunidades de demonstração.
  const uidOf = (local: string) => userBy.get(local) ?? owners.get(local)!;
  const cli = uidOf('cliente'); const carlosId = uidOf('prestador-carlos');
  await must(sb.from('connections').insert({ requester_id: cli, addressee_id: carlosId, status: 'aceita', answered_at: new Date().toISOString() }), 'conexão');
  const conv = await must(sb.from('conversations').insert({ last_message_at: new Date().toISOString() }).select('id').single(), 'conversa');
  await must(sb.from('conversation_members').insert([{ conversation_id: conv.id, user_id: cli, last_read_at: new Date().toISOString() }, { conversation_id: conv.id, user_id: carlosId }]), 'participantes');
  await must(sb.from('messages').insert([
    { conversation_id: conv.id, sender_id: cli, body: 'Oi, Carlos! A pia da cozinha voltou a entupir. Você consegue passar aqui esta semana?' },
    { conversation_id: conv.id, sender_id: carlosId, body: 'Oi, Ana! Consigo na quinta de manhã. Te mando o horário certinho por aqui.' },
  ]), 'mensagens');
  // Comunidades de bairro e profissão não têm dono: zera as da demonstração anterior (só no ambiente de teste).
  await sb.from('communities').delete().neq('slug', '');
  const centro = nb('centro');
  const vizinhos = await must(sb.from('communities').insert({
    slug: 'bairro-centro', name: 'Vizinhos do Centro', kind: 'bairro', neighborhood_id: centro,
    about: 'Recados, indicações e o dia a dia de quem mora no Centro.',
  }).select('id').single(), 'comunidade do bairro');
  await must(sb.from('community_members').insert([cli, uidOf('leitor'), uidOf('lojista')].map((u) => ({ community_id: vizinhos.id, user_id: u }))), 'membros do bairro');
  await must(sb.from('posts').insert({
    author_id: uidOf('lojista'), kind: 'dia_a_dia', community_id: vizinhos.id, neighborhood_id: centro,
    body: 'Bom dia, vizinhos! Alguém sabe se a feira da Rua 14 vai ter barracas no sábado?',
  }), 'post na comunidade');
  const grupo = await must(sb.from('communities').insert({
    slug: 'maes-empreendedoras-cg-demo', name: 'Mães empreendedoras CG (demo)', kind: 'interesse', open: false, created_by: uidOf('lojista'),
    about: 'Grupo fechado para trocar experiências sobre empreender com filhos pequenos.',
  }).select('id').single(), 'grupo fechado');
  await must(sb.from('community_members').insert({ community_id: grupo.id, user_id: uidOf('lojista'), role: 'moderador' }), 'moderação do grupo');
  await must(sb.from('posts').insert({
    author_id: uidOf('lojista'), kind: 'dia_a_dia', community_id: grupo.id,
    body: 'Quem aqui já vendeu em feira de bairro? Quero começar em janeiro.',
  }), 'post no grupo');
  console.log('✓ rede: conexão, conversa e comunidades');

  // Encontro de demonstração: a Bia (loja) vai até a empresa conferida, no endereço comercial verificado, daqui a 3 dias às 10h.
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande' }).format(new Date(Date.now() + 3 * 86400000));
  const { data: addr } = await sb.from('employer_verifications').select('address_line').eq('user_id', uidOf('empresa')).single();
  const meeting = await must(sb.from('meetings').insert({
    kind: 'reuniao', organizer_id: uidOf('lojista'), guest_id: uidOf('empresa'), title: 'Conversa sobre doces para o café da empresa',
    starts_at: `${day}T10:00:00-04:00`, duration_min: 60, mode: 'presencial', place: addr!.address_line, place_kind: 'comercial', status: 'confirmada',
  }).select('id').single(), 'encontro');
  await must(sb.from('meeting_participants').insert([{ meeting_id: meeting.id, user_id: uidOf('lojista') }, { meeting_id: meeting.id, user_id: uidOf('empresa') }]), 'participantes do encontro');
  console.log('✓ encontro de demonstração');

  // Eventos de demonstração da empresa conferida: uma palestra daqui a 10 dias e uma oficina que já aconteceu,
  // em que a cliente esteve presente (pode avaliar e baixar o certificado).
  const at = (days: number, hour: string) => `${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande' }).format(new Date(Date.now() + days * 86400000))}T${hour}:00-04:00`;
  const code = () => Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  await must(sb.from('events').insert({
    organizer_id: uidOf('empresa'), kind: 'palestra', title: 'MEI na prática: como formalizar seu negócio (demo)', speaker: 'Equipe da Empresa Exemplo',
    about: 'Palestra de demonstração: o que é o MEI, como abrir, impostos do mês e como emitir nota. Traga suas dúvidas.',
    starts_at: at(10, '19:00'), ends_at: at(10, '21:00'), mode: 'presencial', place: 'Rua 14 de Julho, 2000, sala 5 (auditório)',
    neighborhood_id: centro, capacity: 40, certificate: true, status: 'publicado', reviewed_at: new Date().toISOString(), created_at: at(-7, '10:00'),
  }), 'palestra de demonstração');
  const past = await must(sb.from('events').insert({
    organizer_id: uidOf('empresa'), kind: 'oficina', title: 'Atendimento ao cliente pelo WhatsApp (demo)', speaker: 'Equipe da Empresa Exemplo',
    about: 'Oficina de demonstração: mensagens prontas, horário de resposta e como pedir avaliação depois do serviço.',
    starts_at: at(-5, '14:00'), ends_at: at(-5, '17:00'), mode: 'presencial', place: 'Rua 14 de Julho, 2000, sala 5 (auditório)',
    neighborhood_id: centro, capacity: 20, certificate: true, status: 'publicado', reviewed_at: new Date().toISOString(), created_at: at(-9, '10:00'),
  }).select('id').single(), 'oficina passada');
  await must(sb.from('event_registrations').insert({ event_id: past.id, user_id: cli, code: code(), checked_in_at: at(-5, '13:55') }), 'presença na oficina');
  console.log('✓ eventos de demonstração');

  // Currículo de demonstração no banco de currículos.
  const candidata = await create('candidata');
  const cvPath = `${candidata.id}/banco-demo.pdf`;
  await must(sb.storage.from('curriculos').upload(cvPath, Buffer.from('%PDF-1.4\n% curriculo de demonstracao\n%%EOF\n'), { contentType: 'application/pdf', upsert: true }), 'pdf demo');
  await must(sb.from('talent_profiles').insert({
    user_id: candidata.id, full_name: 'Joana Exemplo (demo)', desired_role: 'Auxiliar administrativo', email: email('candidata'), phone: '67988887777',
    summary: 'Currículo de demonstração. 2 anos como recepcionista, pacote Office, disponível em horário comercial.',
    neighborhood_id: nb('centro'), resume_path: cvPath, resume_filename: 'curriculo-joana.pdf', resume_size: 40, consent_at: new Date().toISOString(),
  }), 'banco de currículos');
  console.log('✓ currículo Joana Exemplo (demo)');
  await must(sb.from('resumes').insert({
    user_id: candidata.id, full_name: 'Joana Exemplo (demo)', headline: 'Auxiliar administrativo', email: email('candidata'), phone: '67988887777',
    summary: 'Organizada e pontual. Gosto de atender bem as pessoas.', neighborhood_id: nb('centro'),
    experiences: [{ role: 'Recepcionista', company: 'Clínica Exemplo (demo)', start: '2023-02', end: '', current: true, description: 'Agenda, atendimento e caixa.' }],
    education: [{ course: 'Ensino médio', school: 'Escola Estadual Exemplo (demo)', end: '2021', status: 'completo' }],
    skills: ['Pacote Office', 'Atendimento ao público', 'Organização'],
    references_list: [],
    certifications: [{ name: 'Informática básica (demo)', issuer: 'Curso Exemplo (demo)', year: '2022' }],
  }), 'currículo no app');
  // Perfil profissional (V5, Fase 3): a Joana mostra experiência e habilidades e está aberta a trabalho.
  await must(sb.from('public_profiles').insert({
    user_id: candidata.id, headline: 'Recepcionista e auxiliar administrativa', about: 'Perfil de demonstração. Atendo bem, organizo agenda e caixa.',
    open_to_work: true, work_roles: ['Auxiliar administrativo', 'Recepcionista'], show_experience: true, show_education: true, show_skills: true,
  }), 'perfil profissional da Joana');
  // Indicações da rede: a Joana (candidata) indica dois profissionais e está conectada com a conta "contratante",
  // que vê "Indicados pela sua rede" na Início.
  const { data: all } = await sb.auth.admin.listUsers({ perPage: 1000 });
  const idOf = (local: string) => all.users.find((u) => u.email === email(local))!.id;
  await must(sb.from('connections').insert({ requester_id: candidata.id, addressee_id: idOf('contratante'), status: 'aceita', answered_at: new Date().toISOString() }), 'conexão da Joana');
  // V5, Fase 3: a conexão confirma uma habilidade e escreve uma recomendação para a Joana.
  await must(sb.from('skill_endorsements').insert({ endorser_id: idOf('contratante'), user_id: candidata.id, skill: 'Atendimento ao público' }), 'habilidade confirmada');
  await must(sb.from('member_recommendations').insert({ author_id: idOf('contratante'), user_id: candidata.id, relation: 'colega',
    body: 'Recomendação de demonstração: trabalhamos juntas na recepção, sempre pontual e atenciosa com todo mundo.' }), 'recomendação da Joana');
  // Joana também conhece a Bia (lojista): com duas conexões ela pode criar um grupo.
  await must(sb.from('connections').insert({ requester_id: idOf('lojista'), addressee_id: candidata.id, status: 'aceita', answered_at: new Date().toISOString() }), 'conexão Bia e Joana');
  await must(sb.from('recommendations').insert([
    { recommender_id: candidata.id, provider_id: idOf('prestador-carlos'), note: 'Resolveu o vazamento da minha cozinha no mesmo dia. Pontual e caprichoso.' },
    { recommender_id: candidata.id, provider_id: idOf('prestador-pantanal') },
  ]), 'indicações');
  console.log('✓ indicações da rede');
  console.log(`\nAdmin: ${email(demo.admin.email)} / ${demo.password}`);
  console.log(`Cliente: ${email(demo.clients[0].email)} / ${demo.password}`);
  console.log(`Prestadores: prestador-<chave>@${demo.emailDomain} / ${demo.password}`);
  console.log(`Empresa (vagas): ${email('empresa')} / ${demo.password}`);
  console.log(`Lojista (Comércio): ${email('lojista')} / ${demo.password}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
