import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { splitStatements } from './split-statements.mjs';

test('preserves semicolons inside an untagged function body', () => {
  const body = 'CREATE FUNCTION a() RETURNS int AS $$ BEGIN RETURN 1; END; $$ LANGUAGE plpgsql;';
  assert.deepEqual(splitStatements(body + '\nSELECT 2;'), [
    { index: 1, line: 1, text: body },
    { index: 2, line: 2, text: 'SELECT 2;' },
  ]);
});

test('handles tagged bodies with embedded untagged delimiters', () => {
  const body = "DO $tag$ BEGIN RAISE NOTICE '$$;'; END; $tag$;";
  assert.equal(splitStatements(body + ' SELECT 2;')[0].text, body);
  assert.equal(splitStatements(body + ' SELECT 2;').length, 2);
});

test('preserves quoted strings, escaped quotes and quoted identifiers', () => {
  const body = String.raw`SELECT 'x'';--', E'a\';--', 1 AS "quoted;""column";`;
  assert.equal(splitStatements(body + 'SELECT 2;')[0].text, body);
  assert.equal(splitStatements(body + 'SELECT 2;').length, 2);
});

test('keeps line and nested block comments and records the source line', () => {
  const sql = '\n-- ignored ;\n/* ignored /* ; */ ; */\nSELECT 1;\n\nSELECT 2\n\n';
  assert.deepEqual(splitStatements(sql), [
    { index: 1, line: 2, text: '-- ignored ;\n/* ignored /* ; */ ; */\nSELECT 1;' },
    { index: 2, line: 6, text: 'SELECT 2' },
  ]);
});

test('ignores empty and comment-only tails', () => {
  assert.deepEqual(splitStatements(';\n-- trailing ;\n/* trailing ; */'), []);
});

test('every copied migration has at least one nonempty statement', () => {
  const dir = new URL('../../db/port-from-main/', import.meta.url);
  const files = readdirSync(dir);
  assert.equal(files.length, 24);
  for (const file of files) {
    const statements = splitStatements(readFileSync(new URL(file, dir), 'utf8'));
    assert.ok(statements.length, file);
    for (const statement of statements) assert.ok(statement.text.trim(), file);
  }
});
