import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHmac, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(import.meta.url);
const apiRequire = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
apiRequire('reflect-metadata');
const { Pool } = apiRequire('pg');
const { EventEmitter2 } = apiRequire('@nestjs/event-emitter');
const { DatabaseService } = require('../apps/api/dist/database/database.service.js');
const { PlansService } = require('../apps/api/dist/plans/plans.service.js');
const { ChannelsService } = require('../apps/api/dist/messaging/channels.service.js');
const { CryptoService } = require('../apps/api/dist/messaging/crypto.service.js');
const { GraphSendError } = require('../apps/api/dist/messaging/adapters/adapter.js');
const { MessagingService, providerRejectedBeforeDelivery } = require('../apps/api/dist/messaging/messaging.service.js');
const { WhatsAppAdapter } = require('../apps/api/dist/messaging/adapters/whatsapp.adapter.js');
const { MessagingWorker } = require('../apps/api/dist/messaging/messaging.worker.js');
const { WebhooksController } = require('../apps/api/dist/messaging/webhooks.controller.js');
const { WhatsAppTemplatesService } = require('../apps/api/dist/messaging/whatsapp-templates.service.js');

const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
const db = new DatabaseService();
const plans = new PlansService(db);
const channels = new ChannelsService(db, plans, new CryptoService());
const templates = new WhatsAppTemplatesService(db, channels);
const provider = new WhatsAppAdapter();
const messages = new MessagingService(db, channels, new EventEmitter2(), provider, provider, plans);
const worker = new MessagingWorker(db, channels, messages, templates);
const webhooks = new WebhooksController(worker);
const actor = randomUUID();
const tenant = randomUUID();
const other = randomUUID();
const wabaId = '1123456';
const phoneNumberId = '1123457';
const sends = [];
let remoteStatus = 'PENDING';
let remoteComponents = [{ type: 'BODY', text: 'أهلًا {{1}}' }];
let submission;
let refusal;
let sendError;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new globalThis.URL(input);
  assert.equal(url.hostname, 'graph.facebook.com');
  if (url.pathname.endsWith('/phone_numbers')) {
    assert.equal(init.headers.Authorization, 'Bearer synthetic-provider-token');
    return globalThis.Response.json({ data: [{ id: url.pathname.endsWith('/' + wabaId + '/phone_numbers') ? phoneNumberId : '123' }] });
  }
  if (url.pathname.endsWith('/message_templates')) {
    if (init?.method === 'POST') {
      submission = JSON.parse(init.body);
      if (refusal) return globalThis.Response.json({ error: { message: refusal, code: 100 } }, { status: 400 });
      return globalThis.Response.json({ id: submission.category === 'AUTHENTICATION' ? '9010' : '9000', status: 'APPROVED' });
    }
    return globalThis.Response.json({ data: [{ id: '9000', name: 'fixture_notice', language: 'ar', status: remoteStatus,
      category: 'UTILITY', rejected_reason: remoteStatus === 'REJECTED' ? 'Fixture rejection' : null,
      components: remoteComponents }] });
  }
  if (url.pathname.endsWith('/messages')) {
    sends.push(JSON.parse(init.body));
    if (sendError) return globalThis.Response.json({ error: { code: sendError, message: 'Fixture Graph rejection' } }, { status: 400 });
    return globalThis.Response.json({ messages: [{ id: 'sent-' + sends.length }] });
  }
  throw new Error('Unexpected Graph fixture route');
};

try {
  await admin.query('INSERT INTO tenants (id,name,slug) VALUES ($1,$2,$5),($3,$4,$6)',
    [tenant, 'WhatsApp fixture', other, 'Other fixture', tenant, other]);
  await admin.query('INSERT INTO users (id,email,full_name) VALUES ($1,$2,$3)', [actor, actor + '@example.invalid', 'Fixture agent']);
  await admin.query("INSERT INTO subscriptions (tenant_id,plan_id,status) SELECT $1,id,'active' FROM plans WHERE code='free'", [tenant]);
  const channel = await channels.create(tenant, { type: 'whatsapp', name: 'Fixture',
    credentials: { accessToken: 'synthetic-provider-token', phoneNumberId } }, actor);
  assert.equal(channel.settings.wabaId, undefined);
  await assert.rejects(channels.update(tenant, channel.id, { wabaId: '9999999' }, actor), /did not verify/);
  assert.equal((await channels.list(tenant))[0].settings.wabaId, undefined);
  assert.equal((await channels.update(tenant, channel.id, { wabaId }, actor)).settings.wabaId, wabaId);
  const makeDraft = (name) => ({ channelId: channel.id, name, language: 'ar', category: 'UTILITY',
    body: 'أهلًا {{1}}', examples: { '1': 'عميل' } });
  const template = await templates.create(tenant, actor, makeDraft('fixture_notice'));
  assert.equal(template.status, 'pending', 'Submit status must not grant approval');
  refusal = 'Verbatim Graph rejection';
  const draft = await templates.create(tenant, actor, makeDraft('failed_fixture'));
  assert.equal(draft.status, 'draft');
  assert.equal(draft.rejected_reason, refusal);
  refusal = undefined;
  const auth = await templates.create(tenant, actor, {
    channelId: channel.id, name: 'otp_fixture', category: 'AUTHENTICATION', language: 'ar', body: '', examples: {},
  });
  assert.equal(submission.category, 'AUTHENTICATION');
  assert.equal(submission.components[1].buttons[0].otp_type, 'COPY_CODE');
  assert.equal(auth.status, 'pending');
  assert.deepEqual(await templates.list(other, {}), []);
  await assert.rejects(templates.submit(other, actor, template.id), /not found/);
  await assert.rejects(templates.remove(other, actor, draft.id), /not found/);
  const privateEvents = await db.withTenant(other, (client) => client.query('SELECT * FROM whatsapp_template_events'));
  assert.equal(privateEvents.rowCount, 0);
  const route = await db.query('SELECT * FROM public.channel_lookup_waba($1)', [wabaId]);
  assert.deepEqual(Object.keys(route.rows[0]).sort(), ['id', 'status', 'tenant_id']);

  const connected = await channels.lookup('whatsapp', phoneNumberId);
  const received = await messages.receive(connected, { contactExternalId: '100001', externalMessageId: randomUUID(), content: { text: 'Fixture inbound' } });
  await admin.query("UPDATE conversations SET last_inbound_at = now() - interval '25 hours' WHERE id=$1", [received.conversationId]);
  const base = { tenantId: tenant, conversationId: received.conversationId, senderType: 'agent', senderUserId: actor };
  const send = (content) => messages.sendOutbound({ ...base, content });
  const withTemplate = (name) => ({ template: { name, language: 'ar', parameters: [{ type: 'text', text: 'عميل' }] } });
  const errorCode = (code) => (error) => error.getResponse?.().code === code;
  await assert.rejects(send({ text: 'Expired reply' }), errorCode('WINDOW_EXPIRED'));
  await assert.rejects(send(withTemplate('failed_fixture')), errorCode('TEMPLATE_NOT_APPROVED'));

  const hook = async (id) => {
    const body = { entry: [{ id, changes: [{ field: 'message_template_status_update', value: {
      event: 'APPROVED', message_template_id: '9000', message_template_name: 'fixture_notice', message_template_language: 'ar',
    } }] }] };
    const rawBody = Buffer.from(JSON.stringify(body));
    const signature = 'sha256=' + createHmac('sha256', process.env.META_APP_SECRET).update(rawBody).digest('hex');
    assert.deepEqual(await webhooks.whatsapp({ rawBody }, signature, body), { received: true });
    await worker.drain();
  };
  await hook('99999999');
  await hook(wabaId);
  assert.equal((await templates.list(tenant, { status: 'pending' })).some((row) => row.id === template.id), true);
  remoteStatus = 'APPROVED';
  await hook(wabaId);
  const approved = await send(withTemplate('fixture_notice'));
  await messages.dispatchOutbound(tenant, approved.id);
  const sent = await admin.query('SELECT type,status FROM messages WHERE id=$1', [approved.id]);
  assert.deepEqual(sent.rows[0], { type: 'template', status: 'sent' });
  assert.deepEqual(sends[0].template, { name: 'fixture_notice', language: { code: 'ar' },
    components: [{ type: 'body', parameters: [{ type: 'text', text: 'عميل' }] }] });
  assert.ok(sends[0].biz_opaque_callback_data);
  remoteComponents = [
    { type: 'HEADER', format: 'TEXT', text: 'طلب {{1}}' },
    { type: 'BODY', text: 'أهلًا {{1}}' },
    { type: 'FOOTER', text: 'خدمة العملاء' },
  ];
  await templates.sync(tenant, actor, template.id);
  await assert.rejects(send(withTemplate('fixture_notice')), errorCode('TEMPLATE_PARAMETERS'));
  const sections = [
    { type: 'header', parameters: [{ type: 'text', text: '456' }] },
    { type: 'body', parameters: [{ type: 'text', text: 'عميل' }] },
  ];
  const rich = { template: { name: 'fixture_notice', language: 'ar', components: sections } };
  await messages.dispatchOutbound(tenant, (await send(rich)).id);
  assert.deepEqual(sends[1].template.components, sections);
  remoteComponents = [...remoteComponents, { type: 'BUTTONS' }];
  await templates.sync(tenant, actor, template.id);
  const [unsupported] = await templates.list(tenant, { status: 'approved' });
  assert.equal(unsupported.send_block_reason, 'TEMPLATE_BUTTONS_UNSUPPORTED');
  await assert.rejects(send(rich), errorCode('TEMPLATE_BUTTONS_UNSUPPORTED'));
  remoteComponents = [remoteComponents[1]];
  for (const [remote, local] of [['IN_APPEAL', 'in_appeal'], ['LIMIT_EXCEEDED', 'limit_exceeded'], ['NEW_STATUS', 'unknown']]) {
    remoteStatus = remote;
    const updated = await templates.sync(tenant, actor, template.id);
    assert.equal(updated.status, local);
    assert.equal(updated.provider_status, remote);
    await assert.rejects(send(rich), errorCode('TEMPLATE_NOT_APPROVED'));
  }
  remoteStatus = 'APPROVED';
  await templates.sync(tenant, actor, template.id);
  const queued = await send(withTemplate('fixture_notice'));
  remoteStatus = 'REJECTED';
  await templates.sync(tenant, actor, template.id);
  await messages.dispatchOutbound(tenant, queued.id);
  assert.equal(sends.length, 2);
  assert.equal((await admin.query('SELECT status FROM messages WHERE id=$1', [queued.id])).rows[0].status, 'failed');
  await assert.rejects(send(withTemplate('fixture_notice')), errorCode('TEMPLATE_NOT_APPROVED'));
  for (const code of [131047, 132000, 132001]) {
    assert.equal(providerRejectedBeforeDelivery(new GraphSendError('Terminal fixture', 400, true, code)), false);
  }
  assert.equal(providerRejectedBeforeDelivery(new GraphSendError('Rate limit fixture', 429)), true);
  await messages.receive(connected, { contactExternalId: '100001', externalMessageId: randomUUID(), content: { text: 'Window reopened' } });
  const inboundStamp = (await admin.query('SELECT last_inbound_at::text AS stamp FROM conversations WHERE id=$1', [received.conversationId])).rows[0].stamp;
  const staleWindow = await send({ text: 'Provider rejects the open window' });
  sendError = 131047;
  await messages.dispatchOutbound(tenant, staleWindow.id);
  const terminal = (await admin.query('SELECT status,error,dispatch_attempts FROM messages WHERE id=$1', [staleWindow.id])).rows[0];
  assert.equal(terminal.status, 'failed');
  assert.match(terminal.error, /^131047/);
  assert.equal(terminal.dispatch_attempts, 1);
  await assert.rejects(send({ text: 'Now closed locally' }), errorCode('WINDOW_EXPIRED'));
  assert.equal((await admin.query('SELECT last_inbound_at::text AS stamp FROM conversations WHERE id=$1', [received.conversationId])).rows[0].stamp, inboundStamp);
  console.log('PASS signed template events, Graph-confirmed approval, tenant isolation and out-of-window delivery');
} finally {
  globalThis.fetch = realFetch;
  await Promise.all([db.onModuleDestroy(), admin.end()]);
}
