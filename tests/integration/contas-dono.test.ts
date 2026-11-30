import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, DOMAIN, PASSWORD, signIn } from './helpers.ts';

after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Row = { user_id: string; email: string; banned_until: string | null; ban_reason: string | null; is_owner: boolean; total: number };

test('área Contas: só o dono lista, bane com motivo (sessão encerrada, entrada bloqueada) e desfaz; tudo no histórico', async () => {
  const dono = await signIn('admin');
  const outro = await signIn('cliente');
  // outra conta, mesmo admin, não abre
  const { data: cli } = await outro.auth.getUser();
  await admin.from('user_roles').insert({ user_id: cli.user!.id, role: 'admin' });
  assert.match((await outro.rpc('owner_accounts')).error?.message ?? '', /not_allowed/, 'admin que não é dono não vê');
  assert.equal((await outro.rpc('is_owner')).data, false);
  await admin.from('user_roles').delete().eq('user_id', cli.user!.id);
  assert.ok((await outro.from('app_owners').select('user_id')).error, 'tabela de donos não é lida');

  const list = (await dono.rpc('owner_accounts', { p_query: 'leitor@' })).data as Row[];
  assert.equal(list.length, 1);
  assert.equal(list[0].email, `leitor@${DOMAIN}`);
  const leitorId = list[0].user_id;
  const { data: me } = await dono.auth.getUser();
  assert.match((await dono.rpc('owner_ban_account', { p_user: me.user!.id, p_reason: 'teste de banir a si mesmo' })).error?.message ?? '', /cannot_ban/);
  assert.match((await dono.rpc('owner_ban_account', { p_user: leitorId, p_reason: 'abc' })).error?.message ?? '', /reason_required/);

  const leitor = await signIn('leitor');
  assert.equal((await dono.rpc('owner_ban_account', { p_user: leitorId, p_reason: 'Golpe com cobrança antecipada', p_days: 7 })).error, null);
  const banned = ((await dono.rpc('owner_accounts', { p_filter: 'banidas' })).data as Row[]);
  assert.deepEqual(banned.map((b) => b.user_id), [leitorId]);
  assert.equal(banned[0].ban_reason, 'Golpe com cobrança antecipada');
  const { error: e1 } = await anon().auth.signInWithPassword({ email: `leitor@${DOMAIN}`, password: PASSWORD });
  assert.ok(e1, 'não consegue entrar');
  assert.ok((await leitor.auth.refreshSession()).error, 'a sessão aberta caiu');
  const { data: log } = await admin.from('moderation_log').select('action, note').eq('target_id', leitorId).order('id', { ascending: false }).limit(1);
  assert.equal(log![0].action, 'conta_banida');
  assert.match(log![0].note!, /7 dias/);

  assert.equal((await dono.rpc('owner_unban_account', { p_user: leitorId })).error, null);
  const { error: e2 } = await anon().auth.signInWithPassword({ email: `leitor@${DOMAIN}`, password: PASSWORD });
  assert.equal(e2, null, 'entra de novo');
});
