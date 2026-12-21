import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import console from 'node:console';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = createRequire(import.meta.url);
const require = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
require('reflect-metadata');
const { Pool } = require('pg');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { EventEmitter2 } = require('@nestjs/event-emitter');
const { DatabaseService } = root('../apps/api/dist/database/database.service.js');
const { ChannelsService } = root('../apps/api/dist/messaging/channels.service.js');
const { MessagingService } = root('../apps/api/dist/messaging/messaging.service.js');
const { MessagingWorker } = root('../apps/api/dist/messaging/messaging.worker.js');
const { WebhooksController } = root('../apps/api/dist/messaging/webhooks.controller.js');
const { FlowRuntimeService } = root('../apps/api/dist/flows/flow-runtime.service.js');
const { providerRejectedBeforeDelivery } = root('../apps/api/dist/messaging/messaging.service.js');
const { GraphSendError } = root('../apps/api/dist/messaging/adapters/adapter.js');
const { RedisService } = root('../apps/api/dist/redis/redis.service.js');

const db = new DatabaseService();
const channels = new ChannelsService(db);
const provider = {
  async send(_creds, _recipient, _content, key) {
    const result = await globalThis.fetch(process.env.PHASE5_PROVIDER_URL, {
      method: 'POST', headers: { 'idempotency-key': key },
    });
    assert.equal(result.status, 202);
    return { externalId: 'fixture-external-id' };
  },
};
const messaging = new MessagingService(db, channels, new EventEmitter2(), provider, provider);
const worker = new MessagingWorker(db, channels, messaging, { hook: async () => {} });

if (process.argv[2] === 'webhook') {
  class FixtureModule {}
  Module({
    controllers: [WebhooksController],
    providers: [{ provide: MessagingWorker, useValue: { accept: worker.accept.bind(worker) } }],
  })(FixtureModule);
  const app = await NestFactory.create(FixtureModule, { rawBody: true, logger: false });
  await app.listen(0, '127.0.0.1');
  process.send(await app.getUrl());
 } else if (process.argv[2] === 'flow') {
  const runtime = new FlowRuntimeService(db, messaging, new EventEmitter2(),
    { getSettings: async () => ({ enabled: false }) }, {}, { configured: false });
  await runtime.drainMessageJobs();
  await db.onModuleDestroy();
  process.disconnect();
} else if (process.argv[2] === 'outbound') {
  await messaging.dispatchOutbound(process.argv[3], process.argv[4]);
  await db.onModuleDestroy();
} else {
  const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  const keys = [];
  let providerAccepted;
  const accepted = new Promise((resolve) => { providerAccepted = resolve; });
  const http = createServer((request) => {
    keys.push(request.headers['idempotency-key']);
    providerAccepted('accepted');
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const env = { ...process.env, PHASE5_PROVIDER_URL: 'http://127.0.0.1:' + http.address().port };
  const launch = (...args) => fork(fileURLToPath(import.meta.url), args, { env });
  const children = [];
  const kill = async (child) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    assert.deepEqual(await exited, [null, 'SIGKILL']);
  };
  try {
    const tenantId = randomUUID();
    const channel = randomUUID();
    const phone = 'fixture-' + channel;
    const externalId = 'inbound-' + randomUUID();
    await admin.query('INSERT INTO tenants(id, name, slug) VALUES ($1, $2, $3)', [tenantId, 'Messaging smoke', tenantId]);
    await admin.query("INSERT INTO subscriptions (tenant_id, plan_id, status) SELECT $1, id, 'active' FROM plans WHERE code = 'free'", [tenantId]);
    await admin.query("INSERT INTO channels(id, tenant_id, type, name, external_id) VALUES ($1, $2, 'whatsapp', 'Fixture', $3)", [channel, tenantId, phone]);
    const accepting = launch('webhook');
    children.push(accepting);
    const [address] = await Promise.race([once(accepting, 'message'), once(accepting, 'exit')]);
    assert.match(address, /^http:/);
    const body = JSON.stringify({ entry: [{ changes: [{ value: {
      metadata: { phone_number_id: phone },
      messages: [{ id: externalId, from: '100101', type: 'text', text: { body: 'Survives restart' } }],
    } }] }] });
    const signature = createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
    const sendWebhook = () => globalThis.fetch(address + '/webhooks/whatsapp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + signature }, body,
    });
    await admin.query('ALTER TABLE webhook_inbox ADD CONSTRAINT phase5_simulate_rejected_write CHECK (false) NOT VALID');
    try {
      assert.equal((await sendWebhook()).status, 500);
    } finally {
      await admin.query('ALTER TABLE webhook_inbox DROP CONSTRAINT phase5_simulate_rejected_write');
    }
    assert.equal((await sendWebhook()).status, 200);
    assert.equal((await sendWebhook()).status, 200);
    await kill(accepting);
    const stored = await admin.query("SELECT id FROM webhook_inbox WHERE event->>'externalMessageId' = $1 AND completed_at IS NULL", [externalId]);
    assert.equal(stored.rowCount, 1);
    await worker.drain();
    const inbound = await admin.query('SELECT conversation_id, flow_pending FROM messages WHERE external_id = $1', [externalId]);
    assert.equal(inbound.rowCount, 1);
    assert.equal(inbound.rows[0].flow_pending, true);
    console.log('PASS webhook 5xx on failed write, dedupe, and restart after HTTP 200');

    const outboundKey = randomUUID();
    const msg = { tenantId, conversationId: inbound.rows[0].conversation_id, content: { text: 'Do not resend' },
      senderType: 'bot', idempotencyKey: outboundKey };
    const item = await messaging.sendOutbound(msg);
    assert.equal((await messaging.sendOutbound(msg)).id, item.id);
    const sender = launch('outbound', tenantId, item.id);
    children.push(sender);
    const sent = await Promise.race([accepted, once(sender, 'exit')]);
    assert.equal(sent, 'accepted');
    await kill(sender);
    assert.deepEqual(keys, [outboundKey]);
    assert.equal((await admin.query('SELECT status FROM messages WHERE id = $1', [item.id])).rows[0].status, 'queued');
    await admin.query("UPDATE messages SET dispatch_started_at = now() - interval '121 seconds' WHERE id = $1", [item.id]);
    await worker.drain();
    assert.deepEqual(keys, [outboundKey]);
    const recovered = (await admin.query('SELECT status, error, delivery_uncertain FROM messages WHERE id = $1', [item.id])).rows[0];
    assert.equal(recovered.status, 'failed');
    assert.match(recovered.error, /uncertain/);
    assert.equal(recovered.delivery_uncertain, true);
    console.log('PASS crash after provider acceptance without duplicate resend');

    for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'CERT_HAS_EXPIRED']) {
      assert.equal(providerRejectedBeforeDelivery(new TypeError('fetch failed', { cause: { code } })), true);
    }
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET']) {
      assert.equal(providerRejectedBeforeDelivery(new TypeError('fetch failed', { cause: { code } })), false);
    }
    for (const status of [408, 500, 503]) assert.equal(providerRejectedBeforeDelivery(new GraphSendError('fixture', status)), false);
    assert.equal(providerRejectedBeforeDelivery(new GraphSendError('fixture', 429)), true);
    assert.equal(providerRejectedBeforeDelivery(new GraphSendError('fixture', 400, true)), true);
    assert.equal(providerRejectedBeforeDelivery(new GraphSendError('fixture', 400)), false);

    const conversation = inbound.rows[0].conversation_id;
    const graph = { startNodeId: 'q', nodes: [
      { id: 'q', type: 'question', data: { text: 'Fixture question', answerType: 'text', saveAs: 'answer' }, edges: { ok: 'end' } },
      { id: 'end', type: 'end', data: { message: 'Fixture resumed' }, edges: {} },
    ] };
    const flowId = randomUUID();
    const versionId = randomUUID();
    await admin.query("INSERT INTO flows (id, tenant_id, name, draft_graph) VALUES ($1, $2, 'Restart fixture', $3)", [flowId, tenantId, graph]);
    await admin.query(`INSERT INTO flow_versions (id, tenant_id, flow_id, version, graph, triggers)
      VALUES ($1, $2, $3, 1, $4, '[{"type":"first_message"}]')`, [versionId, tenantId, flowId, graph]);
    await admin.query("UPDATE flows SET status = 'published', published_version_id = $2 WHERE id = $1", [flowId, versionId]);
    const runFlowWorker = async () => {
      const child = launch('flow');
      children.push(child);
      assert.deepEqual(await once(child, 'exit'), [0, null]);
    };
    const session = async () => (await admin.query('SELECT status FROM flow_sessions WHERE flow_id = $1', [flowId])).rows[0];
    const flowMessage = async (message) => (await admin.query(
      "SELECT status, error FROM messages WHERE conversation_id = $1 AND content->>'text' = $2", [conversation, message],
    )).rows[0];
    await admin.query(`ALTER TABLE messages ADD CONSTRAINT phase5_block_flow_write
      CHECK (content->>'text' IS DISTINCT FROM 'Fixture question') NOT VALID`);
    try {
      await runFlowWorker();
      assert.equal(await session(), undefined);
      assert.equal(await flowMessage('Fixture question'), undefined);
      const failedJob = (await admin.query('SELECT flow_pending, flow_attempts FROM messages WHERE external_id = $1', [externalId])).rows[0];
      assert.deepEqual(failedJob, { flow_pending: true, flow_attempts: 1 });
    } finally {
      await admin.query('ALTER TABLE messages DROP CONSTRAINT phase5_block_flow_write');
    }
    await admin.query("UPDATE messages SET flow_available_at = now() WHERE external_id = $1", [externalId]);
    await admin.query("UPDATE conversations SET last_inbound_at = now() - interval '25 hours' WHERE id = $1", [conversation]);
    await runFlowWorker();
    assert.equal((await session()).status, 'waiting');
    const expiredMessage = await flowMessage('Fixture question');
    assert.equal(expiredMessage.status, 'failed');
    assert.match(expiredMessage.error, /WINDOW_EXPIRED/);
    const activeChannel = await channels.lookup('whatsapp', phone);
    await messaging.receive(activeChannel, { contactExternalId: '100101', externalMessageId: randomUUID(),
      content: { text: 'An answer' } });
    await runFlowWorker();
    assert.equal((await session()).status, 'completed');
    assert.equal((await flowMessage('Fixture resumed')).status, 'queued');
    console.log('PASS atomic flow checkpoint and outbound write, window expiry, and resume in a fresh process');

    const actor = randomUUID();
    await admin.query('INSERT INTO users (id, email, full_name) VALUES ($1, $2, $3)', [actor, actor + '@example.invalid', 'Fixture agent']);
    const resendKey = randomUUID();
    const resent = await messaging.resendUncertain(tenantId, conversation, item.id, actor, resendKey);
    assert.equal((await messaging.resendUncertain(tenantId, conversation, item.id, actor, resendKey)).id, resent.id);
    await assert.rejects(messaging.resendUncertain(tenantId, conversation, item.id, actor, randomUUID()), /already resent/);
    const audit = await admin.query('SELECT resend_of, sender_user_id FROM messages WHERE id = $1', [resent.id]);
    assert.deepEqual(audit.rows[0], { resend_of: item.id, sender_user_id: actor });

    const exhausted = await messaging.sendOutbound({ ...msg, idempotencyKey: randomUUID(), content: { text: 'Exhausted fixture' } });
    await admin.query("UPDATE messages SET status = 'failed', dispatch_exhausted = true WHERE id = $1", [exhausted.id]);
    assert.equal((await messaging.resendUncertain(tenantId, conversation, exhausted.id, actor, randomUUID())).status, 'queued');
    console.log('PASS confirmed resend is audited, deduplicated and available for exhausted retries');

    await admin.query("UPDATE channels SET status = 'disabled' WHERE id = $1", [channel]);
    const disabled = await db.withTenant(tenantId, (client) => messaging.enqueueOutbound(client,
      { ...msg, idempotencyKey: undefined, content: { text: 'Disabled fixture' } }, true));
    assert.equal(disabled.error, 'Channel is disabled');
    await admin.query('DELETE FROM contact_channels WHERE channel_id = $1', [channel]);
    const missing = await db.withTenant(tenantId, (client) => messaging.enqueueOutbound(client,
      { ...msg, idempotencyKey: undefined, content: { text: 'Missing route fixture' } }, true));
    assert.equal(missing.error, 'Conversation not found');
    console.log('PASS terminal routing failures persist failed bot messages');

    const webhookKey = randomUUID();
    await db.query('SELECT public.messaging_accept_webhook($1, $2, $3)', ['whatsapp', {
      channelType: 'whatsapp', externalChannelId: phone, externalMessageId: webhookKey, kind: 'message',
      content: { text: 'Dead letter fixture' },
    }, webhookKey]);
    await admin.query("UPDATE webhook_inbox SET attempts = 8, lease_until = now() - interval '1 minute' WHERE event_key = $1", [webhookKey]);
    await db.query('SELECT public.messaging_reap_webhook_leases()');
    const ownDeadLetters = await db.withTenant(tenantId, (client) => client.query('SELECT * FROM public.messaging_dead_letters()'));
    assert.ok(ownDeadLetters.rows.some((row) => row.external_id === webhookKey));
    const otherDeadLetters = await db.withTenant(randomUUID(), (client) => client.query('SELECT * FROM public.messaging_dead_letters()'));
    assert.equal(otherDeadLetters.rowCount, 0);
    console.log('PASS webhook dead letters are visible only to their tenant');

    const first = new RedisService();
    const second = new RedisService();
    await Promise.all([first.onModuleInit(), second.onModuleInit()]);
    try {
      const topic = 'phase5:' + randomUUID();
      let receive;
      const published = new Promise((resolve) => { receive = resolve; });
      await second.subscribe(topic, receive);
      await first.publish(topic, 'another-instance');
      assert.equal(await published, 'another-instance');
      let release;
      let entered;
      const gate = new Promise((resolve) => { release = resolve; });
      const acquired = new Promise((resolve) => { entered = resolve; });
      const order = [];
      const task = first.serial(topic, async () => { order.push('first'); entered(); await gate; order.push('first done'); });
      await acquired;
      const competing = second.serial(topic, async () => { order.push('second'); });
      release();
      await Promise.all([task, competing]);
      assert.deepEqual(order, ['first', 'first done', 'second']);
      console.log('PASS Redis cross-instance pub/sub and conversation lock');
    } finally {
      await Promise.all([first.onModuleDestroy(), second.onModuleDestroy()]);
    }
  } finally {
    await Promise.all(children.map(kill));
    http.closeAllConnections();
    await Promise.all([db.onModuleDestroy(), admin.end(), new Promise((resolve) => http.close(resolve))]);
  }
}
