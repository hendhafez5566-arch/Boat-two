import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import process from 'node:process';
const require = createRequire(import.meta.url);
const api = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
api('reflect-metadata');
const { Pool } = api('pg');
const { PlansService } = require('../apps/api/dist/plans/plans.service.js');
const { DatabaseService } = require('../apps/api/dist/database/database.service.js');
const { BillingService } = require('../apps/api/dist/billing/billing.service.js');
const { LIMIT_CATALOGUE } = require('../apps/api/dist/plans/limits.js');

const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
const db = new DatabaseService();
const plans = new PlansService(db);
const id = randomUUID();
function call(path, status, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: 4000, localAddress: '127.0.0.48',
      path, method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, timeout: 10000,
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => {
        try {
          assert.equal(response.statusCode, status, path + ': ' + text);
          resolve(JSON.parse(text));
        } catch (failure) { reject(failure); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Pricing request timed out')));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

try {
  const planList = await call('/plans', 200);
  for (const plan of planList) assert.ok(Object.keys(plan.limits).every((key) => plan.catalogue[key]));
  assert.deepEqual([...new Set(planList.flatMap((plan) => Object.keys(plan.limits)))].sort(), Object.keys(LIMIT_CATALOGUE).sort());

  const account = await call('/auth/register', 201, { workspaceName: 'Pricing fixture',
    fullName: 'Fixture owner', email: id + '@example.invalid', password: 'synthetic-fixture-password' });
  const headers = { authorization: 'Bearer ' + account.accessToken };
  const planCode = 'pricing-fixture-' + id;
  await admin.query(`
    INSERT INTO plans(code, name, price_cents, stripe_price_id, limits)
    SELECT $1, 'Pricing fixture', 1200, 'price_fixture', limits || '{"messages_per_month":1,"contacts":1}'
    FROM plans WHERE code = 'free'
  `, [planCode]);
  await admin.query("UPDATE subscriptions SET plan_id = (SELECT id FROM plans WHERE code=$2), status='active' WHERE tenant_id=$1",
    [account.tenantId, planCode]);
  const advertised = () => call('/plans', 200).then((rows) => rows.find((row) => row.code === planCode));
  const initial = await advertised();
  for (const [key, limit] of Object.entries(initial.limits)) {
    if (limit < 0) continue;
    await assert.rejects(db.withTenant(account.tenantId, (client) => plans.assertWithinLimit(client, key, limit)),
      (error) => error.getStatus() === 403 && error.getResponse().max === limit && error.getResponse().code === 'PLAN_LIMIT');
  }

  const channel = await call('/channels', 201, { type: 'web', name: 'Pricing fixture' }, headers);
  assert.equal((await admin.query("SELECT count(*)::int AS count FROM plans WHERE features ?| ARRAY['white_label','api_access','broadcasts']")).rows[0].count, 0);
  const { id: contact } = await call('/contacts', 201, { name: 'Existing' }, headers);
  await admin.query("INSERT INTO contact_channels(tenant_id,contact_id,channel_id,external_id) VALUES ($1,$2,$3,'visitor-fixture')",
    [account.tenantId, contact, channel.id]);
  const { rows: [conversation] } = await admin.query('INSERT INTO conversations(tenant_id,channel_id,contact_id) VALUES ($1,$2,$3) RETURNING id',
    [account.tenantId, channel.id, contact]);
  const path = '/conversations/' + conversation.id + '/messages';
  await call(path, 201, { text: 'Within quota' }, headers);
  const blocked = await call(path, 403, { text: 'Quota reached' }, headers);
  assert.equal(blocked.code, 'PLAN_LIMIT');
  assert.equal(blocked.max, initial.limits.messages_per_month);
  const visitor = await call('/widget/' + channel.external_id + '/session', 201, {}, { origin: 'http://127.0.0.1:3000' });
  await call('/widget/' + channel.external_id + '/messages?visitorId=' + visitor.visitorId, 201,
    { text: 'New contact', clientMsgId: randomUUID() }, { origin: 'http://127.0.0.1:3000', 'x-visitor-token': visitor.token });
  const contactBlocked = await call('/contacts', 403, { name: 'Over quota' }, headers);
  assert.equal(contactBlocked.code, 'PLAN_LIMIT');
  assert.equal(contactBlocked.max, initial.limits.contacts);
  const dashboard = await call('/workspace', 200, undefined, headers);
  assert.equal(dashboard.usage.contacts, 2);
  assert.equal(dashboard.plan.limits.contacts, 1);
  assert.equal(dashboard.plan.plan_name, 'Pricing fixture');
  await admin.query("UPDATE plans SET limits = limits || '{\"messages_per_month\":2}' WHERE code=$1", [planCode]);
  assert.equal((await advertised()).limits.messages_per_month, 2);
  await call(path, 201, { text: 'Raised quota' }, headers);
  assert.equal((await call(path, 403, { text: 'New maximum reached' }, headers)).max, 2);
  await admin.query(`
    UPDATE subscriptions SET current_period_end=now()+interval '1 day',
      limits_snapshot=(SELECT limits FROM plans WHERE code=$2) WHERE tenant_id=$1
  `, [account.tenantId, planCode]);
  await admin.query("UPDATE plans SET limits = limits || '{\"messages_per_month\":1}' WHERE code=$1", [planCode]);
  assert.equal((await advertised()).limits.messages_per_month, 1);
  assert.equal((await call('/workspace', 200, undefined, headers)).plan.limits.messages_per_month, 2);

  const billing = new BillingService(db);
  Object.assign(billing, { stripe: { prices: { retrieve: async () => ({ active: true,
    unit_amount: 999, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } }) } } });
  await assert.rejects(billing.createCheckout(account.tenantId, id + '@example.invalid', planCode), /does not match Stripe/);
  console.log('PASS advertised limits, live quota changes, paid snapshots and mismatched Stripe price refusal');
} finally { await Promise.all([db.onModuleDestroy(), admin.end()]); }
