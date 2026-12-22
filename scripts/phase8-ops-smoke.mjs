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
  const status = await get('/ops/status', headers);
  assert.equal(status.status, 200);
  assert.equal(Number((await status.json()).counts.channels), Number(before.channels) + 2);
  const metrics = await get('/metrics', headers);
  assert.equal(metrics.status, 200);
  assert.match(metrics.headers.get('content-type'), /^text\/plain/);
  const body = await metrics.text();
  for (const id of [...ids, ...channelKeys, token]) assert.equal(body.includes(id), false);
  for (const metric of ['webhook_pending', 'flow_pending', 'ai_monthly_tokens_cap', 'messages_sent_month',
    'provider_anthropic_success_total', 'uptime_seconds', 'build_info']) {
    assert.match(body, new RegExp('^boat_' + metric + '[ {]', 'm'));
  }
  assert.ok(body.includes('boat_channels ' + (Number(before.channels) + 2) + '\n'));
  assert.equal((await tenantPool.query('SELECT count(*)::int AS n FROM channels')).rows[0].n, 0);
  await assert.rejects(tenantPool.query('SELECT * FROM public.ops_launch_counts($1)', ['inventory']), { code: '42501' });
  await assert.rejects(opsPool.query('SELECT * FROM channels'), { code: '42501' });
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
