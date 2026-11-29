import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, formatPhone, localToIso, maskedPhone, meetingError, meetingWhen, shareText } from '../../src/lib/meetings-shared.ts';

test('encontro: data local de Campo Grande vira ISO e volta formatada', () => {
  assert.equal(localToIso('2026-12-05', '14:00'), '2026-12-05T18:00:00.000Z');
  assert.equal(localToIso('05/12/2026', '14:00'), null);
  assert.equal(localToIso('2026-12-05', '25:99'), null);
  assert.match(meetingWhen('2026-12-05T18:00:00.000Z', '2026-12-05T19:00:00.000Z'), /^sáb\., 5 de dez\. · 14:00 às 15:00$/);
});

test('encontro: telefone completo só quando liberado; mascarado mostra só o final', () => {
  assert.equal(formatPhone('67999991234'), '(67) 99999-1234');
  assert.equal(formatPhone('6733334444'), '(67) 3333-4444');
  assert.equal(maskedPhone('34'), '(••) •••••-••34');
  assert.ok(!maskedPhone('34').includes('9999'));
});

test('encontro: arquivo de calendário com lembretes e texto escapado', () => {
  const ics = buildIcs({
    uid: 'abc', title: 'Visita; orçamento, pia', start: '2026-12-05T18:00:00.000Z', end: '2026-12-05T19:00:00.000Z',
    location: 'Shopping Campo Grande, praça de alimentação', description: 'Linha 1\nLinha 2', now: new Date('2026-12-01T00:00:00Z'),
  });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20261205T180000Z\r\n/);
  assert.match(ics, /SUMMARY:Visita\\; orçamento\\, pia/);
  assert.match(ics, /DESCRIPTION:Linha 1\\nLinha 2/);
  assert.equal((ics.match(/BEGIN:VALARM/g) ?? []).length, 2);
  assert.match(ics, /TRIGGER:-PT24H/);
  assert.match(ics, /TRIGGER:-PT1H/);
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `linha longa: ${line}`);
});

test('encontro: texto para quem acompanha e mensagens de erro', () => {
  const t = shareText({ title: 'Reunião', when: 'sáb., 5 de dez. · 14:00', place: 'Praça Ary Coelho', other: 'Carlos', link: 'https://x/acompanhar/1' });
  assert.match(t, /Onde: Praça Ary Coelho/);
  assert.match(t, /https:\/\/x\/acompanhar\/1$/);
  assert.match(meetingError('invalid_time'), /30 minutos/);
  assert.match(meetingError('ERROR: not_allowed'), /conversa/);
  assert.match(meetingError('???'), /Tente de novo/);
});
