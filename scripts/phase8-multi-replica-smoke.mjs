import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import console from 'node:console';
import process from 'node:process';

if (process.env.PHASE8_FIXTURE_PROVIDER) {
  const fetch = globalThis.fetch;
  globalThis.fetch = (input, options) => {
    const url = new globalThis.URL(input);
    if (url.hostname !== 'graph.facebook.com') return fetch(input, options);
    assert.match(url.pathname, /\/messages$/);
    return fetch(process.env.PHASE8_FIXTURE_PROVIDER, options);
  };
} else {
  const require = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
  const { Pool } = require('pg');
  const { CryptoService } = require('./dist/messaging/crypto.service.js');
  const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  const tenant = randomUUID();
  const channel = randomUUID();
  const heldKey = randomUUID();
  const calls = [];
  const fixtureKeys = new Set([heldKey]);
  const children = [];
  let heldResponse;
  const provider = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const key = JSON.parse(body).biz_opaque_callback_data;
    if (fixtureKeys.has(key)) calls.push(key);
    if (key === heldKey) heldResponse = response;
    else reply(response, key);
  });
  const reply = (response, key) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ messages: [{ id: 'test-' + key }] }));
  };

  async function until(predicate, label, timeout = 8000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await delay(150);
    }
    throw new Error('Timed out waiting for ' + label);
  }

  async function seed(key) {
    const contact = randomUUID();
    const conversation = randomUUID();
    await admin.query('INSERT INTO contacts(id,tenant_id) VALUES ($1,$2)', [contact, tenant]);
    await admin.query('INSERT INTO contact_channels(tenant_id,contact_id,channel_id,external_id) VALUES ($1,$2,$3,$4)',
      [tenant, contact, channel, contact]);
    await admin.query('INSERT INTO conversations(id,tenant_id,channel_id,contact_id,last_inbound_at) VALUES ($1,$2,$3,$4,now())',
      [conversation, tenant, channel, contact]);
    await admin.query(`
      INSERT INTO messages(idempotency_key,tenant_id,channel_id,conversation_id,direction,sender_type,type,content,status)
      VALUES ($1,$2,$3,$4,'out','bot','text','{"text":"Phase 8 fixture"}','queued')
    `, [key, tenant, channel, conversation]);
  }

  async function healthy(port) {
    try {
      return (await globalThis.fetch('http://127.0.0.1:' + port + '/health/live', {
        signal: globalThis.AbortSignal.timeout(1000),
      })).ok;
    } catch {
      return false;
    }
  }

  async function launch(port) {
    const child = spawn(process.execPath, ['--import', fileURLToPath(import.meta.url),
      fileURLToPath(new globalThis.URL('../apps/api/dist/main.js', import.meta.url))], {
      env: { ...process.env, API_PORT: String(port), PHASE8_FIXTURE_PROVIDER: 'http://127.0.0.1:' + provider.address().port },
      stdio: 'inherit',
    });
    children.push(child);
    await until(() => healthy(port), 'replica ' + port);
    return child;
  }

  try {
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    await admin.query('INSERT INTO tenants(id,name,slug) VALUES ($1,$2,$3)', [tenant, 'Lease fixture', tenant]);
    const credentials = new CryptoService().encrypt({ accessToken: 'fixture-token', phoneNumberId: channel });
    await admin.query("INSERT INTO channels(id,tenant_id,type,name,external_id,credentials_enc) VALUES ($1,$2,'whatsapp','Fixture',$3,$4)",
      [channel, tenant, channel, credentials]);
    await seed(heldKey);
    const first = await launch(4017);
    await until(() => heldResponse, 'provider acceptance');
    // Advance the original dispatch timestamp and shorten its live lease so the
    // competing process observes the equivalent of a send near its lease limit.
    await admin.query(`
      UPDATE messages SET dispatch_started_at=now()-interval '121 seconds', dispatch_lease_until=now()+interval '14 seconds'
      WHERE idempotency_key=$1
    `, [heldKey]);
    await launch(4018);
    const remaining = Array.from({ length: 49 }, () => randomUUID());
    remaining.forEach((key) => fixtureKeys.add(key));
    await Promise.all(remaining.map(seed));
    await until(async () => (await admin.query(`
      SELECT 1 FROM messages WHERE idempotency_key=$1 AND status='queued' AND dispatch_lease_until>now()+interval '1 minute'
    `, [heldKey])).rowCount === 1, 'lease renewal', 12500);
    const began = Date.now();
    const stopped = once(first, 'exit');
    first.kill('SIGTERM');
    await delay(350);
    assert.equal(first.exitCode, null, 'worker should wait for provider acknowledgement');
    reply(heldResponse, heldKey);
    assert.deepEqual(await stopped, [0, null]);
    assert.ok(Date.now() - began < 30000);
    assert.ok(await healthy(4018));
    await until(async () => (await admin.query(
      "SELECT count(*)::int AS sent FROM messages WHERE tenant_id=$1 AND status='sent'", [tenant],
    )).rows[0].sent === 50, '50 sent messages');
    assert.equal(calls.length, 50);
    assert.equal(new Set(calls).size, 50);
    const { rows: [counts] } = await admin.query(`
      SELECT count(*) FILTER (WHERE delivery_uncertain)::int AS uncertain,
        count(*) FILTER (WHERE dispatch_lease_until IS NOT NULL)::int AS leases
      FROM messages WHERE tenant_id=$1
    `, [tenant]);
    assert.deepEqual(counts, { uncertain: 0, leases: 0 });
    console.log('PASS two replicas, 50 sends, live lease renewal, SIGTERM exit 0 and zero uncertain deliveries');
  } finally {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
    await admin.end();
  }
}
