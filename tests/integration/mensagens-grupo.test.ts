import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, signIn } from './helpers.ts';

after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Msg = { id: number; body: string; sender_name: string; media_kind: string | null; media_path: string | null; system: string | null; mine: boolean };

test('grupo: só conexões entram, todos leem, quem criou tira pessoas, quem sai perde o acesso', async () => {
  const joana = await signIn('candidata');
  const ana = await signIn('contratante');
  const bia = await signIn('lojista');
  const fora = await signIn('cliente');
  const id = async (c: typeof joana) => (await c.auth.getUser()).data.user!.id;
  const [anaId, biaId, foraId] = [await id(ana), await id(bia), await id(fora)];
  assert.match((await joana.rpc('create_group', { p_title: 'Vizinhos', p_members: [anaId] })).error?.message ?? '', /too_few/);
  assert.match((await joana.rpc('create_group', { p_title: 'Vizinhos', p_members: [anaId, foraId] })).error?.message ?? '', /too_few/, 'quem não é conexão fica de fora');
  const { data: conv, error } = await joana.rpc('create_group', { p_title: 'Vizinhos da rua 7', p_members: [anaId, biaId, foraId] });
  assert.equal(error, null);
  const info = (await bia.rpc('conversation_info', { p_conv: conv })).data as { is_group: boolean; members: unknown[]; admin: boolean };
  assert.equal(info.is_group, true);
  assert.equal(info.members.length, 3);
  assert.equal(info.admin, false);
  assert.equal((await fora.rpc('conversation_info', { p_conv: conv })).data, null);

  assert.equal((await ana.rpc('send_message', { p_conv: conv, p_body: 'Oi, pessoal!' })).error, null);
  const seen = (await bia.rpc('conversation_messages', { p_conv: conv })).data as Msg[];
  assert.equal(seen.at(-1)!.body, 'Oi, pessoal!');
  assert.ok(seen.at(-1)!.sender_name.length > 0, 'mostra quem mandou');
  assert.ok(seen.some((m) => m.system === 'grupo_criado'));
  const inbox = (await bia.rpc('inbox')).data as { conversation_id: string; is_group: boolean; other_name: string; unread: number; members: number }[];
  const row = inbox.find((r) => r.conversation_id === conv)!;
  assert.equal(row.is_group, true);
  assert.equal(row.other_name, 'Vizinhos da rua 7');
  assert.equal(Number(row.unread), 1);
  assert.equal(Number(row.members), 3);

  assert.match((await bia.rpc('group_remove_member', { p_conv: conv, p_user: anaId })).error?.message ?? '', /not_allowed/, 'só quem criou tira');
  assert.equal((await joana.rpc('group_remove_member', { p_conv: conv, p_user: biaId })).error, null);
  assert.equal(((await bia.rpc('conversation_messages', { p_conv: conv })).data as Msg[]).length, 0, 'quem saiu não lê mais');
  assert.match((await bia.rpc('send_message', { p_conv: conv, p_body: 'x' })).error?.message ?? '', /not_allowed/);
  // quem criou sai: a administração passa adiante
  assert.equal((await joana.rpc('leave_group', { p_conv: conv })).error, null);
  assert.equal(((await ana.rpc('conversation_info', { p_conv: conv })).data as { admin: boolean }).admin, true);
  // conversa 1:1 entre Joana e Ana continua separada do grupo
  const { data: dm } = await joana.rpc('start_conversation', { p_user: anaId });
  assert.notEqual(dm, conv);
});

test('foto e áudio: só arquivo da própria pasta; só quem está na conversa recebe o caminho', async () => {
  const joana = await signIn('candidata');
  const ana = await signIn('contratante');
  const fora = await signIn('cliente');
  const joanaId = (await joana.auth.getUser()).data.user!.id;
  const anaId = (await ana.auth.getUser()).data.user!.id;
  const { data: conv } = await joana.rpc('start_conversation', { p_user: anaId });
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(300).fill(1)]);
  const path = `${joanaId}/audio-${crypto.randomUUID()}.webm`;
  assert.equal((await joana.storage.from('message-media').upload(path, webm, { contentType: 'audio/webm' })).error, null);
  assert.ok((await ana.storage.from('message-media').upload(`${joanaId}/x.webm`, webm, { contentType: 'audio/webm' })).error, 'não grava na pasta de outra pessoa');
  assert.match((await ana.rpc('send_message', { p_conv: conv, p_body: '', p_media_kind: 'audio', p_media_path: path })).error?.message ?? '', /invalid_media/, 'não usa arquivo dos outros');
  assert.match((await joana.rpc('send_message', { p_conv: conv, p_body: '' })).error?.message ?? '', /empty/);
  assert.equal((await joana.rpc('send_message', { p_conv: conv, p_body: '', p_media_kind: 'audio', p_media_path: path, p_media_seconds: 7 })).error, null);
  assert.match((await joana.rpc('send_message', { p_conv: conv, p_body: 'de novo', p_media_kind: 'audio', p_media_path: path })).error?.message ?? '', /invalid_media/, 'o mesmo arquivo não vai duas vezes');
  const got = (await ana.rpc('conversation_messages', { p_conv: conv })).data as (Msg & { media_seconds: number })[];
  assert.equal(got.at(-1)!.media_kind, 'audio');
  assert.equal(got.at(-1)!.media_path, path);
  assert.equal(got.at(-1)!.media_seconds, 7);
  assert.equal(((await fora.rpc('conversation_messages', { p_conv: conv })).data as Msg[]).length, 0);
  assert.ok((await fora.storage.from('message-media').download(path)).error, 'o arquivo não é lido direto');
  const inbox = (await ana.rpc('inbox')).data as { conversation_id: string; last_body: string }[];
  assert.equal(inbox.find((r) => r.conversation_id === conv)!.last_body, 'Áudio');
  await admin.storage.from('message-media').remove([path]);
});
