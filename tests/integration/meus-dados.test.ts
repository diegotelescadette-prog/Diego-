import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP, DOMAIN, appCookie } from './helpers.ts';

test('baixar meus dados: só a própria conta, sem dados cifrados nem chaves técnicas', async () => {
  assert.equal((await fetch(`${APP}/conta/meus-dados`, { redirect: 'manual' })).status >= 300, true, 'sem conta não baixa');
  const res = await fetch(`${APP}/conta/meus-dados`, { headers: { cookie: await appCookie('prestador-pantanal') } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition') ?? '', /attachment; filename="meus-dados-\d{4}-\d{2}-\d{2}\.json"/);
  const body = await res.json();
  assert.equal(body.conta.email, `prestador-pantanal@${DOMAIN}`);
  assert.ok(body.cadastro?.length === 1);
  assert.ok(body.perfil_profissional?.length === 1);
  assert.ok(Array.isArray(body.publicacoes));
  const text = JSON.stringify(body);
  assert.doesNotMatch(text, /cpf_ciphertext|"token"|client_token|p256dh/);
  // Tudo que veio é da própria pessoa.
  const me = body.conta.id;
  for (const p of body.publicacoes) assert.equal(p.author_id, me);
  for (const m of body.mensagens_que_enviei ?? []) assert.equal(m.sender_id, me);
});
