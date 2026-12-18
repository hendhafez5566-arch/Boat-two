import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvRow } from './csv';

test('CSV quotes commas, quotes and Arabic multiline text with RFC 4180 line endings', () => {
  assert.equal(csvRow(['أهلاً, "علي"\nمرحباً', null, 0, new Date('2026-01-01T00:00:00Z')]),
    '"أهلاً, ""علي""\nمرحباً","","0","2026-01-01T00:00:00.000Z"\r\n');
});

test('CSV prefixes potentially executable spreadsheet strings', () => {
  assert.equal(csvRow(['=1+1', ' +1', '\ttext', '-5', '@test', -5]),
    "\"'=1+1\",\"' +1\",\"'\ttext\",\"'-5\",\"'@test\",\"-5\"\r\n");
});
