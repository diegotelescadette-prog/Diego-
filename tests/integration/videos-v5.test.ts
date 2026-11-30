import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 2, entrega 5: área Vídeos (feed_v5 com p_media = 'video').
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const videos = async (c: Client) => {
  const { data, error } = await c.rpc('feed_v5', { p_mode: 'recentes', p_city_slug: 'campo-grande-ms', p_limit: 50, p_media: 'video' });
  assert.equal(error, null, error?.message);
  return (data ?? []) as { id: string; media: { kind: string }[] }[];
};

test('Vídeos: só publicações com vídeo, com quem vê e bloqueio de sempre', async () => {
  const joana = await signIn('candidata');
  const conexao = await signIn('contratante');
  const leitor = await signIn('leitor');
  const [joanaId, leitorId] = [await uid(joana), await uid(leitor)];
  const mk = async (body: string, audience: string, kind: 'video' | 'foto' | null) => {
    const { data } = await admin.from('posts').insert({ author_id: joanaId, kind: 'dia_a_dia', body, audience }).select('id').single();
    if (kind) await admin.from('post_media').insert({ post_id: data!.id, kind, path: `${joanaId}/${randomUUID()}.${kind === 'video' ? 'mp4' : 'webp'}` });
    return data!.id as string;
  };
  const pub = await mk('Vídeo público', 'publico', 'video');
  const priv = await mk('Vídeo só conexões', 'conexoes', 'video');
  const foto = await mk('Só foto', 'publico', 'foto');
  const texto = await mk('Só texto', 'publico', null);
  try {
    const l = await videos(leitor);
    assert.ok(l.some((r) => r.id === pub));
    assert.ok(!l.some((r) => r.id === priv), 'só conexões fica fora para quem não é conexão');
    assert.ok(!l.some((r) => r.id === foto || r.id === texto), 'sem vídeo fica fora');
    assert.ok(l.every((r) => r.media.some((m) => m.kind === 'video')));
    assert.ok((await videos(conexao)).some((r) => r.id === priv), 'conexão vê');
    await admin.from('user_blocks').insert({ blocker_id: joanaId, blocked_id: leitorId });
    assert.ok(!(await videos(leitor)).some((r) => r.id === pub), 'bloqueio esconde');
    await admin.from('user_blocks').delete().eq('blocker_id', joanaId).eq('blocked_id', leitorId);
    // chamadas antigas (sem p_media) continuam iguais
    const { data: all } = await leitor.rpc('feed_v5', { p_mode: 'recentes', p_city_slug: 'campo-grande-ms', p_limit: 50 });
    assert.ok((all as { id: string }[]).some((r) => r.id === texto));
    assert.ok((await anon().rpc('feed_v5', { p_mode: 'recentes', p_media: 'video' })).error, 'sem conta não abre');
  } finally {
    await admin.from('user_blocks').delete().eq('blocker_id', joanaId).eq('blocked_id', leitorId);
    await admin.from('posts').delete().in('id', [pub, priv, foto, texto]);
  }
});
