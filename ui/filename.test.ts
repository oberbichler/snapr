import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expandTemplate, tokenValue } from './filename.ts';

const d = new Date(2026, 10, 29, 22, 31, 5); // So, 29. November 2026, 22:31:05

test('Standardvorlage', () => {
  assert.equal(expandTemplate('Snapr %Y-%m-%d %H.%M.%S', d), 'Snapr 2026-11-29 22.31.05');
});

test('Namen in der Sprache der Oberfläche', () => {
  assert.equal(expandTemplate('%A, %d. %B', d, 'de'), 'Sonntag, 29. November');
  assert.equal(expandTemplate('%a %b', d, 'en'), 'Sun Nov');
});

test('12-Stunden-Format, Jahrestag, Kalenderwoche', () => {
  assert.equal(expandTemplate('%I%p', d), '10PM');
  assert.equal(tokenValue('I', new Date(2026, 0, 1, 0, 5), 'en'), '12');
  assert.equal(tokenValue('j', d, 'en'), '333');
  assert.equal(tokenValue('W', d, 'en'), '48');
  assert.equal(tokenValue('W', new Date(2027, 0, 1), 'en'), '53'); // 1.1.2027 gehört zu KW 53/2026
});

test('%% und unbekannte Platzhalter', () => {
  assert.equal(expandTemplate('100%% %Q %y', d), '100% %Q 26');
});
