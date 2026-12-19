import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { AnthropicProvider } = require('../apps/api/dist/ai/providers/anthropic.js');
const { AiService, DEFAULT_SETTINGS } = require('../apps/api/dist/ai/ai.service.js');
const { DatabaseService } = require('../apps/api/dist/database/database.service.js');
const db = new DatabaseService();
const { PlansService } = require('../apps/api/dist/plans/plans.service.js');
const { Pool } = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url))('pg');
const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
const service = new AiService(db, new PlansService(db), { search: async () => [] });
const tokens = new Map();
const success = { text: 'Synthetic reply', inputTokens: 9, outputTokens: 3, toolCalls: [] };
const provider = (chat) => Object.assign(service, { llm: { chat, countInputTokens: async () => 50 } });
const answer = (tenantId, conversationId) => service.answer({
  tenantId, conversationId, settings: { ...DEFAULT_SETTINGS, enabled: true },
  history: [{ role: 'user', text: 'Test question' }], question: 'Test question',
});

async function api(path, status, token, body, method = body ? 'POST' : 'GET') {
  const response = await globalThis.fetch('http://127.0.0.1:4000' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(response.status, status, path);
  return response.json();
}

async function setPlan(tenantId, credits) {
  const code = 'ai-quota-fixture-' + credits;
  await admin.query(`
    INSERT INTO plans (code, name, limits)
    VALUES ($1, $1, $2)
    ON CONFLICT (code) DO NOTHING
  `, [code, JSON.stringify({ agents: 10, ai_credits: credits, ai_daily_replies: 50,
    ai_conversation_daily_replies: 20, ai_daily_replies_max: 60, ai_conversation_daily_replies_max: 25 })]);
  await admin.query('UPDATE subscriptions SET plan_id = (SELECT id FROM plans WHERE code = $1) WHERE tenant_id = $2',
    [code, tenantId]);
}

async function createTenant(label, credits = 1) {
  const session = await api('/auth/register', 201, undefined, {
    email: 'ai-quota-' + label + '@example.invalid', password: 'synthetic-password-for-ai-quota',
    fullName: 'AI quota fixture', workspaceName: 'AI quota ' + label,
  });
  await setPlan(session.tenantId, credits);
  tokens.set(session.tenantId, session.accessToken);
  return session.tenantId;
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

    const throughProvider = await createTenant('provider-http');
    const requests = [];
    const upstream = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      requests.push({ method: request.method, url: request.url, key: request.headers['x-api-key'],
        version: request.headers['anthropic-version'], body: JSON.parse(Buffer.concat(chunks).toString()) });
      response.setHeader('content-type', 'application/json');
      if (request.url === '/v1/messages/count_tokens') {
        response.end(JSON.stringify({ input_tokens: 29 }));
        return;
      }
      response.end(JSON.stringify({
        content: [{ type: 'text', text: 'Reply through the provider adapter' }],
        usage: { input_tokens: 29, output_tokens: 7 }, stop_reason: 'end_turn',
      }));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    try {
      Object.assign(service, { llm: new AnthropicProvider(
        'synthetic-provider-key', 'fixture-model', 'http://127.0.0.1:' + upstream.address().port,
      ) });
      assert.equal((await answer(throughProvider)).text, 'Reply through the provider adapter');
      assert.equal((await answer(throughProvider)).reason, 'credits_exhausted');
      assert.equal(requests.length, 2);
      assert.equal(requests[0].url, '/v1/messages/count_tokens');
      const request = requests[1];
      assert.deepEqual([request.method, request.url, request.key, request.version],
        ['POST', '/v1/messages', 'synthetic-provider-key', '2023-06-01']);
      assert.equal(request.body.model, 'fixture-model');
      assert.ok(request.body.messages.some((message) => JSON.stringify(message).includes('Test question')));
      const usage = await service.usage(throughProvider);
      assert.deepEqual([usage.replies, usage.inputTokens, usage.outputTokens], [1, 29, 7]);
    } finally {
      await new Promise((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve()));
    }

    const budgetTenant = await createTenant('token-budget', 17);
    async function tokenLimits(perReply, monthly) {
      await admin.query(`
        UPDATE plans SET limits = limits || jsonb_build_object(
          'ai_tokens_per_reply', $2::int, 'ai_tokens_monthly', $3::int)
        WHERE id = (SELECT plan_id FROM subscriptions WHERE tenant_id = $1)
      `, [budgetTenant, perReply, monthly]);
    }
    let budgetCalls = 0;
    provider(async () => { budgetCalls++; await setTimeout(150); return success; });
    await tokenLimits(681, 10000);
    assert.equal((await answer(budgetTenant)).reason, 'token_budget_exhausted');
    assert.equal(budgetCalls, 0);
    await tokenLimits(12000, 682);
    const budgetRace = await Promise.all([answer(budgetTenant), answer(budgetTenant)]);
    assert.equal(budgetRace.filter((reply) => !reply.failed).length, 1);
    assert.equal(budgetRace.filter((reply) => reply.reason === 'token_budget_exhausted').length, 1);
    assert.equal(budgetCalls, 1);
    const month = new Date().toISOString().slice(0, 7);
    await api('/ai/platform/usage?month=' + month, 403, tokens.get(budgetTenant));
    const actorResult = await admin.query('SELECT user_id FROM memberships WHERE tenant_id = $1', [budgetTenant]);
    const correction = { previousInputTokens: 9, previousOutputTokens: 3,
      inputTokens: 1, outputTokens: 2, reason: 'Reconcile provider usage' };
    const corrected = await service.correctPlatformUsage(budgetTenant, actorResult.rows[0].user_id, month + '-01', correction);
    const correctionAudit = await service.platformUsageAudit(budgetTenant, month + '-01');
    assert.equal(correctionAudit[0].id, corrected.auditId);
    assert.deepEqual(correctionAudit[0].before_usage, { inputTokens: 9, outputTokens: 3 });
    assert.deepEqual(correctionAudit[0].after_usage, { inputTokens: 1, outputTokens: 2 });
    assert.equal((await service.usage(budgetTenant)).inputTokens, 1);
    await assert.rejects(service.correctPlatformUsage(budgetTenant, actorResult.rows[0].user_id, month + '-01', correction),
      /Usage changed/);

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

    const refunded = await createTenant('refunded', 0);
    let providerCalls = 0;
    provider(async () => { providerCalls++; return success; });
    assert.equal((await answer(refunded)).reason, 'credits_exhausted');
    assert.equal(providerCalls, 0);
    assert.equal((await service.usage(refunded)).daily.pending, 0);
    await setPlan(refunded, 1);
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

    const capped = await createTenant('capped', -1);
    const conversation = randomUUID();
    for (let index = 0; index < 20; index++) assert.equal((await answer(capped, conversation)).failed, false);
    assert.equal((await answer(capped, conversation)).reason, 'credits_exhausted');
    for (let index = 20; index < 50; index++) assert.equal((await answer(capped, randomUUID())).failed, false);
    assert.equal((await answer(capped, randomUUID())).reason, 'credits_exhausted');
    assert.deepEqual((await service.usage(capped)).daily, {
      daily: 50, conversation: 20, dailyMax: 60, conversationMax: 25, replies: 50, pending: 0,
    });
    await assert.rejects(service.saveQuota(capped, 61, 25));
    await api('/ai/quota', 200, tokens.get(capped), { daily: 60, conversation: 25 }, 'PUT');
    const dashboardUsage = await api('/ai/usage', 200, tokens.get(capped));
    assert.equal(dashboardUsage.canEditQuota, true);
    assert.equal(dashboardUsage.daily.daily, 60);
    assert.equal((await answer(capped, conversation)).failed, false);

    const owner = await createTenant('audit-owner');
    const other = await createTenant('audit-other');
    const period = new Date().toISOString().slice(0, 7) + '-01';
    const pending = await service.reserveReply(owner, period);
    const otherPending = await service.reserveReply(other, period);
    assert.ok(pending && otherPending);
    const ownerToken = tokens.get(owner);
    const invitation = await api('/team/invitations', 201, ownerToken, { email: 'quota-agent@example.invalid', role: 'agent' });
    const agent = await api('/auth/accept-invitation', 201, undefined, {
      token: new globalThis.URL(invitation.inviteUrl).searchParams.get('token'),
      password: 'synthetic-agent-password', fullName: 'Quota agent',
    });
    await api('/ai/reservations/release', 403, agent.accessToken, { reason: 'Fixture' });
    await api('/ai/reservations/audit', 403, agent.accessToken);
    await api('/ai/quota', 403, agent.accessToken, { daily: 60, conversation: 25 }, 'PUT');
    const result = await api('/ai/reservations/release', 201, ownerToken, { reason: 'Recover pending fixture' });
    assert.equal(result.released, 1);
    const actor = (await api('/auth/me', 200, ownerToken)).user.id;
    const audit = await api('/ai/reservations/audit', 200, ownerToken);
    assert.equal(audit[0].id, result.auditId);
    assert.equal(audit[0].actor_user_id, actor);
    assert.equal(audit[0].reason, 'Recover pending fixture');
    assert.deepEqual(audit[0].reservation_ids, [pending]);
    assert.deepEqual(await api('/ai/reservations/audit', 200, tokens.get(other)), []);
    assert.equal((await service.usage(other)).daily.pending, 1);
    assert.equal((await service.usage(owner)).daily.pending, 0);
  } finally {
    await Promise.all([db.onModuleDestroy(), admin.end()]);
  }
}
