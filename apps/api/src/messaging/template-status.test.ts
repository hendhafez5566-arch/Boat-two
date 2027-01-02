import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { TEMPLATE_STATUSES, toTemplateStatus } from './template-status';

test('main and Meta statuses map to the native vocabulary enforced by PostgreSQL', () => {
  for (const status of TEMPLATE_STATUSES) {
    assert.deepEqual(toTemplateStatus(status.toLowerCase()), { status, known: true });
  }
  assert.deepEqual(toTemplateStatus('SOMETHING_NEW'), { status: 'UNKNOWN', known: false });
  const sql = readFileSync(resolve(__dirname, '../database/migrations/141_whatsapp_template_approval.sql'), 'utf8');
  const constraint = sql.match(/CHECK \(status IN \(([^)]+)\)\)/)?.[1];
  assert.ok(constraint);
  assert.deepEqual(Array.from(constraint.matchAll(/'([^']+)'/g), ([, value]) => value), TEMPLATE_STATUSES);
});
