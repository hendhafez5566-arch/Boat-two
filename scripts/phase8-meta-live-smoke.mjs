import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import process from 'node:process';
import { json, liveApi, poll, smoke, testingEnabled } from './live-smoke-support.mjs';

await smoke('Meta template', [
  'LIVE_API_URL', 'LIVE_SMOKE_TEST_TARGET', 'META_SMOKE_API_TOKEN', 'META_SMOKE_GRAPH_TOKEN',
  'META_SMOKE_DATABASE_URL', 'META_SMOKE_CHANNEL_ID', 'META_SMOKE_CONVERSATION_ID', 'META_SMOKE_RECIPIENT',
], async (pass) => {
  testingEnabled();
  const api = liveApi();
  const token = process.env.META_SMOKE_API_TOKEN;
  const { tenant } = await api('/workspace', { token });
  const channelId = process.env.META_SMOKE_CHANNEL_ID;
  const conversationId = process.env.META_SMOKE_CONVERSATION_ID;
  const recipient = process.env.META_SMOKE_RECIPIENT;
  assert.match(recipient, /^[1-9][0-9]{7,14}$/, 'Test recipient must be in E.164 form without +');
  const version = process.env.META_GRAPH_VERSION || 'v21.0';
  assert.match(version, /^v\d+\.\d+$/, 'Invalid Graph API version');
  const approvalSeconds = Number(process.env.META_SMOKE_APPROVAL_SECONDS || '300');
  assert.ok(Number.isInteger(approvalSeconds) && approvalSeconds >= 1 && approvalSeconds <= 900,
    'Approval timeout must be 1–900 seconds');
  const require = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
  const { Pool } = require('pg');
  const db = new Pool({
    connectionString: process.env.META_SMOKE_DATABASE_URL, max: 1, connectionTimeoutMillis: 5000,
    statement_timeout: 5000, options: '-c default_transaction_read_only=on',
  });
  async function evidence(sql, params) {
    const client = await db.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id]);
      const result = await client.query(sql, params);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  try {
    const { rows } = await evidence(`
      SELECT ch.settings->>'wabaId' AS waba FROM conversations v JOIN channels ch ON ch.id=v.channel_id JOIN contact_channels cc
        ON cc.channel_id=v.channel_id AND cc.contact_id=v.contact_id
      WHERE v.tenant_id=$1 AND ch.id=$2 AND v.id=$3 AND cc.external_id=$4 AND ch.type='whatsapp'
        AND ch.deleted_at IS NULL AND ch.status='active'
    `, [tenant.id, channelId, conversationId, recipient]);
    assert.equal(rows.length, 1, 'The test recipient does not match the configured test conversation and channel');
    const waba = rows[0].waba;
    assert.match(waba ?? '', /^\d+$/, 'The test channel lacks a WhatsApp Business Account ID');
    const stamp = new Date().toISOString().replace(/[^0-9]/g, '');
    const name = 'boat_two_smoke_' + stamp;
    const language = 'en_US';
    const template = await api('/whatsapp/templates', { method: 'POST', token, body: {
      channelId, name, language, category: 'UTILITY',
      body: 'Hello, we have completed the verification you requested for your Boat Two test account.',
    } });
    assert.ok(template.id && /^\d+$/.test(template.meta_template_id ?? ''), 'Template submission did not return a Meta ID');
    pass('submitted', `template=${name} meta_id=${template.meta_template_id}`);

    const graph = await poll('independent Graph template decision', async () => {
      const graphUrl = new globalThis.URL(`https://graph.facebook.com/${version}/${waba}/message_templates`);
      graphUrl.searchParams.set('name', name);
      graphUrl.searchParams.set('fields', 'id,name,language,status');
      const result = await json(graphUrl, { token: process.env.META_SMOKE_GRAPH_TOKEN });
      const row = result.data.find((entry) => entry.id === template.meta_template_id && entry.name === name && entry.language === language);
      return row && ['APPROVED', 'REJECTED'].includes(row.status) ? row : null;
    }, approvalSeconds * 1000, 5000);
    assert.equal(graph.status, 'APPROVED', `Meta rejected ${name}`);
    pass('approved by Graph');

    const callback = await poll('recorded template status webhook', async () => {
      const { rows: [event] } = await evidence(`
        SELECT event.id, event.to_status, template.provider_status, template.status
        FROM whatsapp_template_events event JOIN whatsapp_templates template
          ON template.id=event.template_id AND template.tenant_id=event.tenant_id
        WHERE event.tenant_id=$1 AND template.id=$2 AND template.name=$3 AND event.payload->>'name'=$3
          AND event.actor_user_id IS NULL AND event.to_status='approved'
          AND template.provider_status=$4 AND template.status='approved'
        ORDER BY event.created_at DESC LIMIT 1
      `, [tenant.id, template.id, name, graph.status]);
      return event;
    });
    pass('webhook recorded matching Graph decision', callback.id);
    const { id } = await api(`/conversations/${conversationId}/messages`, {
      method: 'POST', token, headers: { 'idempotency-key': randomUUID() }, body: { template: { name, language } },
    });
    assert.ok(id, 'The API did not queue a message');
    const delivered = await poll('provider acceptance and delivery webhook', async () => {
      const { rows: [message] } = await evidence('SELECT status,external_id FROM messages WHERE tenant_id=$1 AND id=$2', [tenant.id, id]);
      if (message?.status === 'failed') throw new Error('Test message failed; inspect the dedicated tenant inbox');
      return message?.external_id && ['delivered', 'read'].includes(message.status) ? message : null;
    });
    pass('test recipient delivery confirmed', `message=${id} status=${delivered.status}`);
  } finally {
    await db.end();
  }
});
