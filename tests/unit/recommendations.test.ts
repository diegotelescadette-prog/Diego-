import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkLabel, normalize, recommendError, recommendedLabel } from '../../src/lib/recommendations-shared.ts';

test('indicações: contagem e "quem você conhece"', () => {
  assert.equal(recommendedLabel(1), 'Indicado por 1 pessoa');
  assert.equal(recommendedLabel(12), 'Indicado por 12 pessoas');
  assert.equal(networkLabel(0, []), null);
  assert.equal(networkLabel(1, ['Joana']), 'Joana indicou');
  assert.equal(networkLabel(2, ['Joana', 'Pedro']), 'Joana e Pedro indicaram');
  assert.equal(networkLabel(5, ['Joana', 'Pedro', 'Ana']), 'Joana, Pedro e mais 3 que você conhece indicaram');
  assert.equal(networkLabel(2, []), '2 pessoas que você conhece indicaram');
});

test('indicações: mensagens de erro e leitura da resposta', () => {
  assert.match(recommendError('blocked_word'), /palavra/);
  assert.match(recommendError('rate_limited'), /amanhã/);
  assert.match(recommendError('not_allowed'), /Não é possível/);
  assert.equal(normalize(null), null);
  assert.deepEqual(normalize({ total: '2', network: '1', names: ['A'], notes: [], mine: false, my_note: null }),
    { total: 2, network: 1, names: ['A'], notes: [], mine: false, my_note: null });
});
