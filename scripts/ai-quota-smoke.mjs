import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { AiService, DEFAULT_SETTINGS } = require('../apps/api/dist/ai/ai.service.js');
const { DatabaseService } = require('../apps/api/dist/database/database.service.js');
const db = new DatabaseService();
let limit = 1;
const plans = { getTenantPlan: async () => ({ plan_code: 'fixture', limits: { ai_credits: limit, ai_daily_replies: 50, ai_conversation_daily_replies: 20, ai_daily_replies_max: 60, ai_conversation_daily_replies_max: 25 } }) };
const service = new AiService(db, plans, { search: async () => [] });
const success = { text: 'Synthetic reply', inputTokens: 9, outputTokens: 3, toolCalls: [] };
const provider = (chat) => Object.assign(service, { llm: { chat } });
const answer = (tenantId, conversationId) => service.answer({
  tenantId, conversationId, settings: { ...DEFAULT_SETTINGS, enabled: true },
  history: [{ role: 'user', text: 'Test question' }], question: 'Test question',
});

async function createTenant(label) {
  const response = await globalThis.fetch('http://127.0.0.1:4000/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ai-quota-' + label + '@example.invalid', password: 'synthetic-password-for-ai-quota',
      fullName: 'AI quota fixture', workspaceName: 'AI quota ' + label }),
  });
  assert.equal(response.status, 201);
  return (await response.json()).tenantId;
}

if (process.argv[2] === '--crash-fixture') {
  provider(async () => {
    process.send('reserved');
    await setTimeout(30000);
    return success;
  });
  await answer(process.argv[3]);
} else {
  try {
    const first = await createTenant('concurrent');
    let calls = 0;
    provider(async () => { calls++; await setTimeout(750); return success; });
    const replies = await Promise.all(Array.from({ length: 20 }, () => answer(first)));
    assert.equal(replies.filter((reply) => !reply.failed).length, 1);
    assert.equal(replies.filter((reply) => reply.reason === 'credits_exhausted').length, 19);
    assert.equal(calls, 1);
    const usage = await service.usage(first);
    assert.deepEqual([usage.replies, usage.inputTokens, usage.outputTokens], [1, 9, 3]);

    const crashed = await createTenant('crashed');
    const child = fork(fileURLToPath(import.meta.url), ['--crash-fixture', crashed]);
    const exited = once(child, 'exit');
    const [signal] = await Promise.race([once(child, 'message'), exited]);
    assert.equal(signal, 'reserved');
    child.kill('SIGKILL');
    assert.deepEqual(await exited, [null, 'SIGKILL']);
    assert.equal((await answer(crashed)).reason, 'credits_exhausted');
    await db.withTenant(crashed, (client) => client.query(
      "UPDATE ai_reply_reservations SET reserved_at = now() - interval '6 minutes'",
    ));
    await service.sweepReservations();
    const remaining = await db.withTenant(crashed, (client) => client.query('SELECT id FROM ai_reply_reservations'));
    assert.equal(remaining.rowCount, 0);
    provider(async () => success);
    assert.equal((await answer(crashed)).failed, false);
    assert.equal((await service.usage(first)).replies, 1);

    const refunded = await createTenant('refunded');
    limit = 0;
    let providerCalls = 0;
    provider(async () => { providerCalls++; return success; });
    assert.equal((await answer(refunded)).reason, 'credits_exhausted');
    assert.equal(providerCalls, 0);
    assert.equal((await service.usage(refunded)).daily.pending, 0);
    limit = 1;
    provider(async () => { throw new Error('Synthetic provider failure'); });
    assert.equal((await answer(refunded)).reason, 'provider_error');
    assert.equal((await service.usage(refunded)).remaining, 1);
    assert.equal((await service.usage(refunded)).daily.pending, 0);
    provider(async () => ({ ...success, text: ' ' }));
    assert.equal((await answer(refunded)).reason, 'empty_reply');
    assert.equal((await service.usage(refunded)).remaining, 1);
    assert.equal((await service.usage(refunded)).daily.pending, 0);
    provider(async () => success);
    assert.equal((await answer(refunded)).failed, false);

    limit = -1;
    const capped = await createTenant('capped');
    const conversation = randomUUID();
    for (let index = 0; index < 20; index++) assert.equal((await answer(capped, conversation)).failed, false);
    assert.equal((await answer(capped, conversation)).reason, 'credits_exhausted');
    for (let index = 20; index < 50; index++) assert.equal((await answer(capped, randomUUID())).failed, false);
    assert.equal((await answer(capped, randomUUID())).reason, 'credits_exhausted');
    assert.deepEqual((await service.usage(capped)).daily, {
      daily: 50, conversation: 20, dailyMax: 60, conversationMax: 25, replies: 50, pending: 0,
    });
    await assert.rejects(service.saveQuota(capped, 61, 25));
    await service.saveQuota(capped, 60, 25);
    assert.equal((await answer(capped, conversation)).failed, false);
  } finally {
    await db.onModuleDestroy();
  }
}
