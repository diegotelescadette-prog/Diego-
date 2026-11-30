import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv } from '../../src/lib/csv.ts';

test('planilha: separador ";", aspas escapadas e fórmulas desligadas', () => {
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('Ana; Bia'), '"Ana; Bia"');
  assert.equal(csvCell('diz "oi"'), '"diz ""oi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+5567'), "'+5567");
  assert.equal(csvCell('@soma'), "'@soma");
  const out = toCsv(['A', 'B'], [[1, 'x'], [null, 'linha\nquebrada']]);
  assert.ok(out.startsWith('﻿A;B\r\n1;x\r\n'));
  assert.ok(out.endsWith(';"linha\nquebrada"\r\n'));
});
