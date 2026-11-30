import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelOf, pointsText, POINT_RULES } from '../../src/lib/points-shared.ts';

test('pontos: níveis, quanto falta e texto', () => {
  assert.deepEqual(levelOf(0), { name: 'Iniciante', next: { name: 'Ativo', missing: 100 } });
  assert.equal(levelOf(99).name, 'Iniciante');
  assert.equal(levelOf(100).name, 'Ativo');
  assert.deepEqual(levelOf(450), { name: 'Destaque', next: { name: 'Referência', missing: 250 } });
  assert.deepEqual(levelOf(700), { name: 'Referência', next: null });
  assert.equal(pointsText(1), '1 ponto');
  assert.equal(pointsText(1200), '1.200 pontos');
  assert.equal(new Set(POINT_RULES.map((r) => r.rule)).size, 8);
});
