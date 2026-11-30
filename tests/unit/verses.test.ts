import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSES, verseDay, verseFor } from '../../src/lib/verses.ts';

test('versículo: troca às 5h de Campo Grande (9h UTC) e um por dia em sequência', () => {
  assert.equal(verseDay(new Date('2026-12-01T08:59:00Z')), '2026-11-30', 'antes das 5h ainda é o de ontem');
  assert.equal(verseDay(new Date('2026-12-01T09:00:00Z')), '2026-12-01');
  assert.notDeepEqual(verseFor('2026-12-01'), verseFor('2026-12-02'));
  assert.deepEqual(verseFor('2026-12-01'), verseFor('2026-12-01'));
  const refs = new Set(VERSES.map((v) => v.ref));
  assert.equal(refs.size, VERSES.length, 'sem repetidos');
  assert.ok(VERSES.length >= 80);
  for (const v of VERSES) assert.match(v.text, /[.!?”]$/, `${v.ref} termina com pontuação`);
});
