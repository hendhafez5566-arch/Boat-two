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
const { RedisService } = root('../apps/api/dist/redis/redis.service.js');

const db = new DatabaseService();
const channels = new ChannelsService(db);
const provider = {
  async send(_creds, _recipient, _content, key) {
    const result = await globalThis.fetch(process.env.PHASE5_PROVIDER_URL, {
      method: 'POST', headers: { 'idempotency-key': key },
    });
    assert.equal(result.status, 202);
    if (process.argv[2] === 'outbound') {
      process.send('accepted');
      await once(process, 'message');
    }
    return { externalId: 'fixture-external-id' };
  },
};
const messaging = new MessagingService(db, channels, new EventEmitter2(), provider, provider);
const worker = new MessagingWorker(db, channels, messaging);

if (process.argv[2] === 'webhook') {
  class FixtureModule {}
  Module({
    controllers: [WebhooksController],
    providers: [{ provide: MessagingWorker, useValue: { accept: worker.accept.bind(worker) } }],
  })(FixtureModule);
  const app = await NestFactory.create(FixtureModule, { rawBody: true, logger: false });
  await app.listen(0, '127.0.0.1');
  process.send(await app.getUrl());
} else if (process.argv[2] === 'outbound') {
  await messaging.dispatchOutbound(process.argv[3], process.argv[4]);
  await db.onModuleDestroy();
} else {
  const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  const keys = [];
  const http = createServer((request, response) => {
    keys.push(request.headers['idempotency-key']);
    response.writeHead(202).end();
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
    const [sent] = await Promise.race([once(sender, 'message'), once(sender, 'exit')]);
    assert.equal(sent, 'accepted');
    await kill(sender);
    assert.deepEqual(keys, [outboundKey]);
    assert.equal((await admin.query('SELECT status FROM messages WHERE id = $1', [item.id])).rows[0].status, 'queued');
    await admin.query("UPDATE messages SET dispatch_started_at = now() - interval '121 seconds' WHERE id = $1", [item.id]);
    await worker.drain();
    assert.deepEqual(keys, [outboundKey]);
    const recovered = (await admin.query('SELECT status, error FROM messages WHERE id = $1', [item.id])).rows[0];
    assert.equal(recovered.status, 'failed');
    assert.match(recovered.error, /uncertain/);
    console.log('PASS crash after provider acceptance without duplicate resend');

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
    await Promise.all([db.onModuleDestroy(), admin.end(), new Promise((resolve) => http.close(resolve))]);
  }
}
