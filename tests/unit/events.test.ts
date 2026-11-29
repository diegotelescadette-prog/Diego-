import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durationLabel, eventError, normalizeTicket, parsePrice, priceLabel, spotsLabel, ticketLabel } from '../../src/lib/events-shared.ts';

test('evento: preço gratuito ou em reais, e leitura do formulário', () => {
  assert.equal(priceLabel(0), 'Gratuito');
  assert.equal(priceLabel(2550), 'R$ 25,50');
  assert.equal(parsePrice(''), 0);
  assert.equal(parsePrice('25'), 2500);
  assert.equal(parsePrice('R$ 25,50'), 2550);
  assert.equal(parsePrice('25.5'), 2550);
  assert.equal(parsePrice('abc'), null);
  assert.equal(parsePrice('-3'), null);
});

test('evento: ingresso em dois blocos e código digitado de qualquer jeito', () => {
  assert.equal(ticketLabel('K7QX2M9P'), 'K7QX-2M9P');
  assert.equal(normalizeTicket(' k7qx-2m9p '), 'K7QX2M9P');
});

test('evento: vagas restantes, duração para o certificado e erros', () => {
  assert.equal(spotsLabel(10, 10), 'Vagas esgotadas');
  assert.equal(spotsLabel(10, 9), 'Resta 1 vaga');
  assert.equal(spotsLabel(10, 3), 'Restam 7 vagas');
  assert.equal(durationLabel('2026-12-05T18:00:00Z', '2026-12-05T20:00:00Z'), '2 horas');
  assert.equal(durationLabel('2026-12-05T18:00:00Z', '2026-12-05T19:30:00Z'), '1 hora e 30 minutos');
  assert.match(eventError('sold_out'), /vagas acabaram/);
  assert.match(eventError('not_verified'), /confirme primeiro/);
});
