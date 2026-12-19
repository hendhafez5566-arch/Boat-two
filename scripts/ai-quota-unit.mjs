import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://fixture@localhost/fixture',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'synthetic-fixture-jwt-secret-000000',
  WIDGET_TOKEN_SECRET: 'synthetic-fixture-widget-key-000000',
  ENCRYPTION_KEY: '00'.repeat(32),
});
const { AiService, DEFAULT_SETTINGS } = createRequire(import.meta.url)('../apps/api/dist/ai/ai.service.js');
const reservations = new Set();
let limit = 0;
let sequence = 0;
const db = {
  async withTenant(tenant, run) {
    assert.equal(tenant, 'fixture');
    return run({
      async query(sql, args) {
        if (sql.includes('INSERT INTO ai_reply_reservations')) {
          assert.equal(args[2], limit);
          if (limit === 0) return { rows: [] };
          const id = String(++sequence);
          reservations.add(id);
          return { rows: [{ id }] };
        }
        if (sql.includes('DELETE FROM ai_reply_reservations')) reservations.delete(args[0]);
        return { rows: [] };
      },
    });
  },
};
const service = new AiService(db, { getTenantPlan: async () => ({ limits: { ai_credits: limit } }) }, {
  search: async () => [],
});
const reserve = () => service.reserveReply('fixture', '2026-12-01');
assert.equal(await reserve(), null);
limit = -1;
const first = await reserve();
const second = await reserve();
assert.notEqual(first, second);
await service.releaseReply('fixture', first);
await service.releaseReply('fixture', first);
assert.deepEqual([...reservations], [second]);

const answer = () => service.answer({
  tenantId: 'fixture', settings: { ...DEFAULT_SETTINGS, enabled: true },
  history: [{ role: 'user', text: 'Fixture' }], question: 'Fixture',
});
Object.assign(service, { llm: { chat: async () => { throw new Error('Fixture error'); } } });
assert.equal((await answer()).reason, 'provider_error');
assert.deepEqual([...reservations], [second]);
Object.assign(service, { llm: { chat: async () => ({ text: ' ', toolCalls: [] }) } });
assert.equal((await answer()).reason, 'empty_reply');
assert.deepEqual([...reservations], [second]);
