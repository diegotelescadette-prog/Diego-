import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { admin, anon, signIn } from './helpers.ts';

// V5, Fase 3, entrega 7: perfil profissional (frase, sobre, capa, "Aberto a trabalho" e o que do currículo aparece).
after(() => execSync('npm run -s seed:demo', { stdio: 'ignore' }));

type Client = Awaited<ReturnType<typeof signIn>>;
const uid = async (c: Client) => (await c.auth.getUser()).data.user!.id;
const view = async (c: Client, id: string) => (await c.rpc('public_profile', { p_user: id })).data as Record<string, unknown> | null;

test('perfil profissional: só a dona edita; do currículo só o que ela ligar, sem contato nem referências; bloqueio esconde', async () => {
  const joana = await signIn('candidata');
  const leitor = await signIn('leitor');
  const [joanaId, leitorId] = [await uid(joana), await uid(leitor)];
  await admin.from('public_profiles').delete().eq('user_id', joanaId);
  await admin.from('resumes').update({ references_list: [{ name: 'Ref Secreta', relation: 'ex-chefe', phone: '67911112222' }] }).eq('user_id', joanaId);
  try {
    // sem perfil ainda: nada do currículo aparece
    let v = await view(leitor, joanaId);
    assert.deepEqual(v!.experiences, []);
    assert.equal(v!.open_to_work, false);

    // a dona cria; textos são limpos; tudo do currículo começa desligado
    assert.equal((await joana.from('public_profiles').insert({ user_id: joanaId, headline: '  Auxiliar   administrativa ', open_to_work: true, work_roles: ['Caixa', ' Caixa ', 'Recepcionista'] })).error, null);
    v = await view(leitor, joanaId);
    assert.equal(v!.headline, 'Auxiliar administrativa');
    assert.deepEqual(v!.work_roles, ['Caixa', 'Recepcionista'], 'sem repetidas, na ordem escrita');
    assert.deepEqual(v!.experiences, []);
    assert.deepEqual(v!.skills, []);

    // ligando: experiência, formação, certificações e habilidades; nunca telefone, e-mail, nome completo ou referências
    assert.equal((await joana.from('public_profiles').update({ show_experience: true, show_education: true, show_skills: true }).eq('user_id', joanaId)).error, null);
    v = await view(leitor, joanaId);
    assert.equal((v!.experiences as { role: string }[])[0].role, 'Recepcionista');
    assert.ok((v!.education as unknown[]).length > 0);
    assert.ok((v!.skills as string[]).includes('Pacote Office'));
    const text = JSON.stringify(v);
    for (const secret of ['67988887777', '67911112222', 'Ref Secreta', '@demo']) assert.ok(!text.includes(secret), `não vaza ${secret}`);

    // outra conta não edita, não lê a tabela e não cria no nome dela
    await leitor.from('public_profiles').update({ headline: 'invadido' }).eq('user_id', joanaId);
    assert.equal((await view(leitor, joanaId))!.headline, 'Auxiliar administrativa');
    assert.equal((await leitor.from('public_profiles').select('user_id').eq('user_id', joanaId)).data!.length, 0);
    assert.ok((await leitor.from('public_profiles').insert({ user_id: joanaId, headline: 'x' })).error);

    // limites e regras: até 3 funções, palavra ofensiva, capa só na própria pasta
    assert.ok((await joana.from('public_profiles').update({ work_roles: ['a', 'b', 'c', 'd'] }).eq('user_id', joanaId)).error);
    const { data: bw } = await admin.from('blocked_words').select('word').limit(1).single();
    if (bw) assert.ok((await joana.from('public_profiles').update({ about: `sou ${bw.word}` }).eq('user_id', joanaId)).error, 'palavra ofensiva');
    assert.ok((await joana.from('public_profiles').update({ cover_path: `${leitorId}/cover-00000000-0000-0000-0000-000000000000.webp` }).eq('user_id', joanaId)).error, 'capa fora da pasta');
    assert.equal((await joana.from('public_profiles').update({ cover_path: `${joanaId}/cover-00000000-0000-0000-0000-000000000000.webp` }).eq('user_id', joanaId)).error, null);

    // bloqueio esconde o perfil dos dois lados; sem conta não chama
    await admin.from('user_blocks').insert({ blocker_id: joanaId, blocked_id: leitorId });
    assert.equal(await view(leitor, joanaId), null);
    await admin.from('user_blocks').delete().eq('blocker_id', joanaId).eq('blocked_id', leitorId);
    assert.ok((await anon().rpc('public_profile', { p_user: joanaId })).error);
  } finally {
    await admin.from('resumes').update({ references_list: [] }).eq('user_id', joanaId);
  }
});
