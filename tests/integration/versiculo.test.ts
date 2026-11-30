import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, signIn } from './helpers.ts';

after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

test('versículo: um aviso por dia, nada para quem desligou; aparelhos só pelas funções', async () => {
  const c = await signIn('leitor');
  const me = (await c.auth.getUser()).data.user!.id;
  await admin.from('notifications').delete().eq('user_id', me).eq('kind', 'versiculo');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande' }).format(new Date(Date.now() - 5 * 3600_000));
  assert.equal((await c.rpc('daily_verse_notice', { p_day: day, p_ref: 'Salmos 23:1' })).error, null);
  await c.rpc('daily_verse_notice', { p_day: day, p_ref: 'Salmos 23:1' });
  const count = async () => (await admin.from('notifications').select('id').eq('user_id', me).eq('kind', 'versiculo')).data!.length;
  assert.equal(await count(), 1, 'só um por dia');
  await c.rpc('daily_verse_notice', { p_day: '2099-01-01', p_ref: 'x' });
  assert.equal(await count(), 1, 'data futura não entra');
  assert.equal((await c.rpc('set_verse_pref', { p_on: false })).error, null);
  await admin.from('notifications').delete().eq('user_id', me).eq('kind', 'versiculo');
  await c.rpc('daily_verse_notice', { p_day: day, p_ref: 'Salmos 23:1' });
  assert.equal(await count(), 0, 'desligado não avisa');
  assert.equal(((await c.from('notification_prefs').select('verse').single()).data as { verse: boolean }).verse, false);

  assert.equal((await c.rpc('save_push_subscription', { p_endpoint: 'https://push.example.test/abc', p_p256dh: 'k', p_auth: 'a' })).error, null);
  assert.equal((await c.rpc('push_device_count')).data, 1);
  assert.ok((await c.from('push_subscriptions').select('id')).error, 'tabela não é lida direto');
  assert.ok((await c.rpc('save_push_subscription', { p_endpoint: 'http://inseguro', p_p256dh: 'k', p_auth: 'a' })).error, 'só https');
  const outro = await signIn('cliente');
  await outro.rpc('remove_push_subscription', { p_endpoint: 'https://push.example.test/abc' });
  assert.equal((await c.rpc('push_device_count')).data, 1, 'outra conta não apaga');
  await c.rpc('remove_push_subscription', { p_endpoint: 'https://push.example.test/abc' });
  assert.equal((await c.rpc('push_device_count')).data, 0);
});
