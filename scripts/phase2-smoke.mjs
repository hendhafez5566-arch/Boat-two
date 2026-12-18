import assert from 'node:assert/strict';
import console from 'node:console';
import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import process from 'node:process';

const api = 'http://127.0.0.1:4000';

async function request(path, status, { method = 'GET', token, body, headers } = {}) {
  const response = await globalThis.fetch(api + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal: globalThis.AbortSignal.timeout(10000),
  });
  assert.equal(response.status, status, path);
  return response;
}

async function register(label) {
  return (await request('/auth/register', 201, {
    method: 'POST',
    body: {
      email: label + '@example.invalid',
      password: 'synthetic-password',
      fullName: label,
      workspaceName: label,
    },
  })).json();
}

const owner = await register('phase2-owner');
const other = await register('phase2-other');
const token = owner.accessToken;
const channel = await (await request('/channels', 201, {
  token, method: 'POST',
  body: { type: 'whatsapp', name: 'قناة تجريبية', credentials: {
    phoneNumberId: '111222333', accessToken: 'fake-local-provider-token',
  } },
})).json();

async function inbound(id, text) {
  const body = JSON.stringify({ entry: [{ changes: [{ value: {
    metadata: { phone_number_id: channel.external_id },
    messages: [{ id, from: '201001234567', type: 'text', text: { body: text } }],
  } }] }] });
  const signature = createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  await request('/webhooks/whatsapp', 200, {
    method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=' + signature },
  });
}

async function csv(name, accessToken = token, query = '') {
  const response = await request('/export/' + name + '.csv' + query, 200, { token: accessToken });
  assert.match(response.headers.get('content-type'), /^text\/csv/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes.subarray(0, 3), Buffer.from([239, 187, 191]));
  return bytes.toString('utf8');
}

let conversations;
await inbound('phase2-first', 'رسالة عربية, "مقتبسة"');
for (let attempt = 0; attempt < 30; attempt++) {
  conversations = await (await request('/conversations', 200, { token })).json();
  if (conversations.items.length > 0) break;
  await setTimeout(200);
}
assert.equal(conversations.items.length, 1);
const id = conversations.items[0].id;
const messages = await (await request('/conversations/' + id + '/messages', 200, { token })).json();
const messageId = messages.items[0].id;
assert.equal((await (await request('/inbox/settings', 200, { token })).json()).can_export, true);
assert.match(await csv('conversations'), /قناة تجريبية/);
assert.match(await csv('messages'), /رسالة عربية, ""مقتبسة""/);
assert.doesNotMatch(await csv('messages', other.accessToken), /رسالة عربية/);
assert.doesNotMatch(await csv('messages', token, '?to=2000-01-01'), /رسالة عربية/);
assert.match(await csv('messages', token, '?from=2000-01-01&to=2099-01-01'), /رسالة عربية/);
await request('/export/messages.csv?from=2020-01-01&to=2019-01-01', 400, { token });

for (const role of ['admin', 'agent']) {
  const { inviteUrl } = await (await request('/team/invitations', 201, {
    method: 'POST', token, body: { email: role + '@example.invalid', role },
  })).json();
  const membership = await (await request('/auth/accept-invitation', 201, {
    method: 'POST',
    body: { token: new globalThis.URL(inviteUrl).searchParams.get('token'), password: 'synthetic-password', fullName: role },
  })).json();
  await request('/export/messages.csv', role === 'admin' ? 200 : 403, { token: membership.accessToken });
  const settings = await (await request('/inbox/settings', 200, { token: membership.accessToken })).json();
  assert.equal(settings.can_export, role === 'admin');
  await request('/channels/' + channel.id + '?purge=true', 403, { method: 'DELETE', token: membership.accessToken });
}

await request('/channels/' + channel.id + '?purge=true', 409, { method: 'DELETE', token });
await request('/channels/' + channel.id, 200, { method: 'DELETE', token });
assert.deepEqual(await (await request('/channels', 200, { token })).json(), []);
assert.deepEqual((await (await request('/conversations', 200, { token })).json()).items, []);
assert.equal((await (await request('/conversations/counts', 200, { token })).json()).active, 0);
await request('/conversations/' + id, 404, { token });
const conversation = '/conversations/' + id;
await request(conversation + '/messages', 404, { token });
await request(conversation + '/messages/' + messageId + '/media', 404, { token });
await request(conversation + '/messages', 404, { token, method: 'POST', body: { text: 'Test' } });
await request(conversation + '/notes', 404, { token, method: 'POST', body: { text: 'Test' } });
await request(conversation, 404, { token, method: 'PATCH', body: { status: 'closed' } });
for (const action of ['read', 'takeover', 'release', 'auto-assign']) {
  await request(conversation + '/' + action, 404, { token, method: 'POST' });
}
for (let index = 1; index <= 4; index++) {
  await request('/channels', 201, { token, method: 'POST', body: { type: 'web', name: 'Fixture ' + index } });
}
await request('/channels', 403, { token, method: 'POST', body: { type: 'web', name: 'Beyond limit' } });
await request('/channels/' + channel.id, 404, { method: 'PATCH', token, body: { status: 'active' } });
await inbound('phase2-after-delete', 'رسالة بعد الحذف');
assert.match(await csv('conversations'), /قناة تجريبية/);
assert.match(await csv('messages'), /رسالة عربية/);
assert.doesNotMatch(await csv('messages'), /رسالة بعد الحذف/);
console.log('PASS: role checks, tenant isolation, Arabic CSV, dates, and retained soft-deleted history');
