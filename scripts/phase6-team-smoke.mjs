import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
const { Pool } = require('pg');
const admin = new Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
const app = new Pool({ connectionString: process.env.DATABASE_URL });
const password = 'synthetic-team-password';
const email = () => randomUUID() + '@example.invalid';
async function request(path, status, token, body, method = body ? 'POST' : 'GET') {
  const { code, result } = await new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', localAddress: '127.0.0.37', port: 4000, path, method, timeout: 10000,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    }, (response) => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { data += chunk; });
      response.on('end', () => {
        try { resolve({ code: response.statusCode, result: JSON.parse(data) }); }
        catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Team test request timed out')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
  assert.equal(code, status, path.replace(/invitation\/[^/]+$/, 'invitation/[redacted]') + ': ' + JSON.stringify(result));
  return result;
}
const register = (workspaceName) => request('/auth/register', 201, null, { email: email(), password, fullName: 'Owner', workspaceName });
const invite = (team, address, role) => request('/team/invitations', 201, team.accessToken, { email: address, role });
const tokenOf = (invitation) => new globalThis.URL(invitation.inviteUrl).searchParams.get('token');

try {
  const a = await register('Team A');
  const b = await register('Team B');
  const free = await register('Free team');
  await admin.query(`
    UPDATE subscriptions SET plan_id = (SELECT id FROM plans WHERE code = 'free'), status = 'active'
    WHERE tenant_id = $1
  `, [free.tenantId]);
  await request('/team/invitations', 403, free.accessToken, { email: email(), role: 'agent' });
  const bInvite = await invite(b, email(), 'agent');
  const address = email();
  const first = await invite(a, address, 'admin');
  const duplicate = await request('/team/invitations', 409, a.accessToken, { email: address, role: 'admin' });
  assert.equal(duplicate.invitationId, first.id);
  await request('/team/invitations/' + bInvite.id, 404, a.accessToken, undefined, 'DELETE');
  await request('/team/invitations/' + first.id, 200, a.accessToken, undefined, 'DELETE');
  await request('/auth/invitation/' + tokenOf(first), 400);
  const active = await invite(a, address, 'admin');
  const lookup = await request('/auth/invitation/' + tokenOf(active), 200);
  assert.deepEqual(Object.keys(lookup).sort(), ['email', 'expiresAt', 'role', 'workspaceName']);
  assert.equal(lookup.workspaceName, 'Team A');
  const accepted = await request('/auth/accept-invitation', 201, null, { token: tokenOf(active), password, fullName: 'Team fixture' });
  assert.equal(accepted.tenantId, a.tenantId);
  await request('/auth/invitation/' + tokenOf(active), 400);
  await request('/team/invitations', 409, a.accessToken, { email: address, role: 'agent' });
  const member = (await request('/auth/me', 200, accepted.accessToken)).user;
  const team = await request('/team', 200, a.accessToken);
  assert.ok(!team.pendingInvitations.some((entry) => entry.id === bInvite.id));
  const bOwner = (await request('/auth/me', 200, b.accessToken)).user.id;
  assert.ok(!team.members.some((entry) => entry.user_id === bOwner));
  await request('/workspace/audit', 200, accepted.accessToken);
  await request('/team/members/' + member.id, 200, a.accessToken, { role: 'agent' }, 'PATCH');
  await request('/workspace/audit', 401, accepted.accessToken);
  const signedIn = await request('/auth/login', 200, null, { email: address, password, tenantId: a.tenantId });
  assert.equal((await request('/team', 200, signedIn.accessToken)).pendingInvitations.length, 0);
  await request('/workspace/audit', 403, signedIn.accessToken);
  const fixture = await request('/channels', 201, a.accessToken, { type: 'web', name: 'Team fixture' });
  const contact = (await admin.query('INSERT INTO contacts (tenant_id, name) VALUES ($1, $2) RETURNING id', [a.tenantId, 'Team customer'])).rows[0].id;
  const conv = (await admin.query('INSERT INTO conversations (tenant_id, channel_id, contact_id, assigned_to) VALUES ($1,$2,$3,$4) RETURNING id',
    [a.tenantId, fixture.id, contact, member.id])).rows[0].id;
  const closed = (await admin.query(
    "INSERT INTO conversations (tenant_id, channel_id, contact_id, assigned_to, status) VALUES ($1,$2,$3,$4,'closed') RETURNING id",
    [a.tenantId, fixture.id, contact, member.id],
  )).rows[0].id;
  await request('/conversations/' + conv + '/notes', 201, signedIn.accessToken, { text: 'Preserved note' });
  await request('/team/members/' + member.id, 200, a.accessToken, undefined, 'DELETE');
  await request('/team', 401, signedIn.accessToken);
  const thread = await request('/conversations/' + conv + '/messages', 200, a.accessToken);
  assert.ok(thread.items.some((message) => message.content.text === 'Preserved note' && message.sender_name.includes('(removed)')));
  assert.ok(thread.items.some((message) => message.content.event === 'unassigned'));
  const assignments = await admin.query('SELECT id, status, assigned_to FROM conversations WHERE id IN ($1,$2)', [conv, closed]);
  assert.equal(assignments.rowCount, 2);
  assert.ok(assignments.rows.every((row) => row.assigned_to === null));
  assert.equal(assignments.rows.find((row) => row.id === closed).status, 'closed');
  const closedThread = await request('/conversations/' + closed + '/messages', 200, a.accessToken);
  assert.equal(closedThread.items.filter((message) => message.content.event === 'unassigned').length, 1);
  const audit = await request('/workspace/audit', 200, a.accessToken);
  assert.ok(audit.items.some((entry) => entry.action === 'invitation.accepted' && entry.actor_user_id === member.id && entry.actor_label.includes(address)));
  assert.ok(!audit.items.some((entry) => entry.target_id === bInvite.id));
  const client = await app.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId]);
    for (const table of ['memberships', 'invitations', 'audit_events']) {
      assert.equal((await client.query(`SELECT 1 FROM ${table} WHERE tenant_id = $1`, [b.tenantId])).rowCount, 0);
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  console.log('PASS team invitations, role revocation, preserved attribution, tenant isolation, and free seat limit');
} finally {
  await Promise.all([admin.end(), app.end()]);
}
