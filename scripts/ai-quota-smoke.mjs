import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { AiService, DEFAULT_SETTINGS } = require('../apps/api/dist/ai/ai.service.js');
const { DatabaseService } = require('../apps/api/dist/database/database.service.js');

async function createTenant(label) {
  const response = await globalThis.fetch('http://127.0.0.1:4000/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'ai-quota-' + label + '@example.invalid',
      password: 'synthetic-password-for-ai-quota',
      fullName: 'AI quota fixture',
      workspaceName: 'AI quota ' + label,
    }),
  });
  assert.equal(response.status, 201);
  return (await response.json()).tenantId;
}

const db = new DatabaseService();
const plans = { getTenantPlan: async () => ({ plan_code: 'fixture', limits: { ai_credits: 1 } }) };
const knowledge = { search: async () => [] };
const service = new AiService(db, plans, knowledge);
const success = { text: 'Synthetic reply', inputTokens: 9, outputTokens: 3, toolCalls: [] };
let calls = 0;
let finishProvider;
let providerStarted;
const started = new Promise((resolve) => { providerStarted = resolve; });
Object.assign(service, { llm: { chat: async () => {
  calls++;
  providerStarted();
  return new Promise((resolve) => { finishProvider = resolve; });
} } });
const answer = (tenantId) => service.answer({
  tenantId, settings: { ...DEFAULT_SETTINGS, enabled: true },
  history: [{ role: 'user', text: 'Test question' }], question: 'Test question',
});

try {
  const first = await createTenant('concurrent');
  const pending = answer(first);
  await started;
  const blocked = await answer(first);
  assert.equal(blocked.reason, 'credits_exhausted');
  assert.equal(calls, 1);
  finishProvider(success);
  assert.equal((await pending).text, success.text);
  const usage = await service.usage(first);
  assert.equal(usage.replies, 1);
  assert.equal(usage.inputTokens, 9);
  assert.equal(usage.outputTokens, 3);

  const second = await createTenant('failure');
  Object.assign(service, { llm: { chat: async () => { throw new Error('Synthetic provider failure'); } } });
  assert.equal((await answer(second)).reason, 'provider_error');
  assert.equal((await service.usage(second)).remaining, 1);
  Object.assign(service, { llm: { chat: async () => success } });
  assert.equal((await answer(second)).failed, false);
  assert.equal((await service.usage(first)).replies, 1);
  assert.equal((await service.usage(second)).replies, 1);
} finally {
  await db.onModuleDestroy();
}
