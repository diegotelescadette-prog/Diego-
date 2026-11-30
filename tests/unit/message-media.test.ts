import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioType, durationLabel } from '../../src/lib/message-media.ts';

const pad = (h: number[]) => new Uint8Array([...h, ...new Array(20).fill(0)]);

test('áudio: formato pelos primeiros bytes, não pelo nome', () => {
  assert.equal(audioType(pad([0x1a, 0x45, 0xdf, 0xa3]))?.ext, 'webm');
  assert.equal(audioType(pad([0x4f, 0x67, 0x67, 0x53]))?.ext, 'ogg');
  assert.equal(audioType(pad([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))?.ext, 'm4a');
  assert.equal(audioType(pad([0x49, 0x44, 0x33]))?.ext, 'mp3');
  assert.equal(audioType(pad([0x25, 0x50, 0x44, 0x46])), null, 'PDF não passa');
  assert.equal(audioType(new Uint8Array([0x1a])), null);
});

test('áudio: duração em minutos e segundos', () => {
  assert.equal(durationLabel(7), '0:07');
  assert.equal(durationLabel(90), '1:30');
  assert.equal(durationLabel(null), '0:00');
});
