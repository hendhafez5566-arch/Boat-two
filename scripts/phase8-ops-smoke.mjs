import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import console from 'node:console';
import process from 'node:process';

const require = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
const { Pool } = require('pg');
const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
const tenantPool = new Pool({ connectionString: process.env.DATABASE_URL });
const opsPool = new Pool({ connectionString: process.env.METRICS_DATABASE_URL });
const target = 'http://127.0.0.1:4016';
const token = process.env.OPS_TOKEN;
const ids = [randomUUID(), randomUUID()];
const channelKeys = [randomUUID(), randomUUID()];
const headers = { 'x-ops-token': token };
const get = (path, auth) => globalThis.fetch(target + path, { headers: auth });
try {
  for (const path of ['/metrics', '/ops/status']) {
    assert.equal((await get(path)).status, 401);
    assert.equal((await get(path, { 'x-ops-token': 'incorrect-ops-token-with-sufficient-length' })).status, 401);
  }
  const baseline = await get('/ops/status', headers);
  assert.equal(baseline.status, 200);
  const { counts: before } = await baseline.json();
  await admin.query('INSERT INTO tenants(id,name,slug) VALUES ($1,$3,$3),($2,$4,$4)', [...ids, ...channelKeys]);
  await admin.query("INSERT INTO channels(tenant_id,type,name,external_id) VALUES ($1,'web',$3,$3),($2,'web',$4,$4)", [...ids, ...channelKeys]);
  const { rows: [channel] } = await admin.query('SELECT id FROM channels WHERE tenant_id = $1', [ids[0]]);
  const { rows: [contact] } = await admin.query('INSERT INTO contacts(tenant_id) VALUES ($1) RETURNING id', [ids[0]]);
  const { rows: [conversation] } = await admin.query(
    'INSERT INTO conversations(tenant_id,channel_id,contact_id) VALUES ($1,$2,$3) RETURNING id',
    [ids[0], channel.id, contact.id],
  );
  const { rows: [message] } = await admin.query(`
    INSERT INTO messages(tenant_id,channel_id,conversation_id,direction,sender_type,type,content,status,created_at)
    VALUES ($1,$2,$3,'out','bot','text','{}','queued',
      (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 minute')
    RETURNING id`, [ids[0], channel.id, conversation.id]);
  await admin.query("UPDATE messages SET status = 'sent' WHERE id = $1", [message.id]);
  const status = await get('/ops/status', headers);
  assert.equal(status.status, 200);
  const { counts } = await status.json();
  assert.equal(counts.channels, before.channels + 2);
  assert.equal(counts.messages_sent_month, before.messages_sent_month + 1);
  const metrics = await get('/metrics', headers);
  assert.equal(metrics.status, 200);
  assert.match(metrics.headers.get('content-type'), /^text\/plain/);
  const body = await metrics.text();
  for (const id of [...ids, ...channelKeys, token]) assert.equal(body.includes(id), false);
  for (const metric of ['webhook_pending', 'flow_pending', 'ai_monthly_tokens_cap', 'messages_sent_month',
    'provider_anthropic_success_total', 'uptime_seconds', 'build_info']) {
    assert.match(body, new RegExp('^boat_' + metric + '[ {]', 'm'));
  }
  assert.match(body, /^# TYPE boat_stripe_billing_audit_failures_total counter$/m);
  assert.match(body, /^boat_stripe_billing_audit_failures_total 0$/m);
  assert.ok(body.includes('boat_channels ' + (Number(before.channels) + 2) + '\n'));
  assert.equal((await tenantPool.query('SELECT count(*)::int AS n FROM channels')).rows[0].n, 0);
  await assert.rejects(tenantPool.query('SELECT * FROM public.ops_launch_counts($1)', ['inventory']), { code: '42501' });
  await assert.rejects(opsPool.query('SELECT * FROM channels'), { code: '42501' });
  const locked = await admin.connect();
  try {
    await locked.query('BEGIN');
    await locked.query('LOCK TABLE webhook_inbox IN ACCESS EXCLUSIVE MODE');
    const partial = await get('/metrics', headers);
    assert.equal(partial.status, 200);
    const samples = await partial.text();
    assert.match(samples, /^boat_metrics_group_up_webhooks 0$/m);
    assert.match(samples, /^boat_metrics_group_up_inventory 1$/m);
    assert.match(samples, /^boat_channels [0-9]+$/m);
    assert.doesNotMatch(samples, /^boat_webhook_pending /m);
  } finally {
    await locked.query('ROLLBACK');
    locked.release();
  }
  await admin.query('REVOKE EXECUTE ON FUNCTION public.ops_launch_counts(text) FROM boat_metrics');
  try {
    const failure = await get('/ops/status', headers);
    assert.equal(failure.status, 503);
    const details = await failure.json();
    assert.equal(details.reason, 'metrics_database_failed');
    assert.ok(['webhooks', 'messaging', 'ai', 'inventory'].includes(details.group));
  } finally {
    await admin.query('GRANT EXECUTE ON FUNCTION public.ops_launch_counts(text) TO boat_metrics');
  }
  console.log('PASS metrics auth, aggregate visibility, denied raw reads, redaction, and query failure');
} finally {
  await admin.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [ids]);
  await Promise.all([admin.end(), tenantPool.end(), opsPool.end()]);
}
