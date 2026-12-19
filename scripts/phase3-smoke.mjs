import assert from 'node:assert/strict';
import console from 'node:console';
import { request } from 'node:http';

const apiHost = '127.0.0.1';
const webOrigin = 'http://127.0.0.1:3000';
const password = 'phase-three-fixture-password';

function call(path, { port = 4000, ip = '127.0.0.5', method = 'GET', body, token, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: apiHost, port, localAddress: ip, path, method, timeout: 10000,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...headers,
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers,
        data: res.headers['content-type']?.includes('application/json') && text ? JSON.parse(text) : {},
      }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function expect(path, status, options) {
  const response = await call(path, options);
  assert.equal(response.status, status, path + ' ' + JSON.stringify(response.data));
  return response;
}

const good = await expect('/health', 200, { headers: { Origin: webOrigin } });
assert.equal(good.headers['access-control-allow-origin'], webOrigin);
const denied = await expect('/health', 200, { headers: { Origin: 'https://outside.invalid' } });
assert.equal(denied.headers['access-control-allow-origin'], undefined);
assert.equal(good.headers['x-content-type-options'], 'nosniff');
assert.equal(good.headers['x-frame-options'], 'DENY');
assert.match(good.headers['content-security-policy'], /frame-ancestors 'none'/);
await expect('/health', 400, { headers: { 'X-Forwarded-For': '192.0.2.10' } });
await expect('/login', 400, { port: 3000, headers: { 'X-Forwarded-For': '192.0.2.10' } });
await expect('/health', 200, { ip: '127.0.0.20', headers: { 'X-Forwarded-For': '192.0.2.10' } });
await expect('/login', 200, { ip: '127.0.0.20', port: 3000, headers: { 'X-Forwarded-For': '192.0.2.10' } });
assert.equal(good.headers['cross-origin-resource-policy'], undefined);

const auth = { email: 'phase3-owner@example.invalid', password };
const signup = { ...auth, fullName: 'Phase Three', workspaceName: 'Phase Three' };
const loginOptions = { port: 3000, method: 'POST', body: signup, headers: { Origin: webOrigin } };
await expect('/api/session/register', 403, { ...loginOptions, headers: { Origin: 'https://outside.invalid' } });
const login = await expect('/api/session/register', 201, loginOptions);
assert.equal(typeof login.data.accessToken, 'string');
assert.equal(login.data.refreshToken, undefined);
const [setCookie] = login.headers['set-cookie'];
assert.match(setCookie, /HttpOnly/i);
assert.match(setCookie, /Secure/i);
assert.match(setCookie, /SameSite=Strict/i);
assert.match(setCookie, /Max-Age=604800/);
const cookie = setCookie.split(';')[0];
const refreshOptions = { port: 3000, method: 'POST', headers: { Origin: webOrigin, Cookie: cookie } };
const renewed = await expect('/api/session/refresh', 200, refreshOptions);
assert.equal(renewed.data.refreshToken, undefined);
await expect('/api/session/refresh', 401, refreshOptions);
const newCookie = renewed.headers['set-cookie'][0].split(';')[0];
const logout = await expect('/api/session/logout', 204, { ...refreshOptions, headers: { Origin: webOrigin, Cookie: newCookie } });
assert.match(logout.headers['set-cookie'][0], /Max-Age=0/);
await expect('/api/session/refresh', 401, { ...refreshOptions, headers: { Origin: webOrigin, Cookie: newCookie } });

const token = login.data.accessToken;
const fixture = { type: 'whatsapp', name: 'Reconnection fixture', credentials: {
  phoneNumberId: '444555666', accessToken: 'synthetic-not-provider-token',
} };
const first = await expect('/channels', 201, { token, method: 'POST', body: fixture });
const otherWorkspace = await expect('/auth/register', 201, {
  ip: '127.0.0.6', method: 'POST',
  body: { ...signup, email: 'phase3-second@example.invalid' },
});
const otherToken = otherWorkspace.data.accessToken;
const conflict = await expect('/channels', 409, { token: otherToken, method: 'POST', body: fixture });
assert.equal(conflict.data.message, 'Could not connect this channel. Check the account details or contact support.');
await expect('/channels/' + first.data.id, 200, { token, method: 'DELETE' });
const attached = await expect('/channels', 201, { token: otherToken, method: 'POST', body: fixture });
assert.notEqual(attached.data.id, first.data.id);

const { data: { external_id: key } } = await expect('/channels', 201, {
  token, method: 'POST', body: { type: 'web', name: 'Widget fixture', settings: { allowedOrigins: ['https://widget.invalid'] } },
});
const visitorOptions = { ip: '127.0.0.7', method: 'POST', body: {}, headers: { Origin: 'https://widget.invalid' } };
const widget = '/widget/' + key;
const session = await expect(widget + '/session', 201, visitorOptions);
assert.equal(session.headers['access-control-allow-origin'], 'https://widget.invalid');
await expect(widget + '/config', 403, { headers: { Origin: 'https://outside.invalid' } });
const messages = widget + '/messages?visitorId=' + session.data.visitorId;
const pollOptions = {
  ip: visitorOptions.ip, headers: { Origin: 'https://widget.invalid', 'x-visitor-token': session.data.token },
};
for (let index = 0; index < 120; index++) await expect(messages, 200, pollOptions);
await expect(messages, 429, pollOptions);
const renewedWidget = await expect(widget + '/session', 201, {
  ...visitorOptions, headers: pollOptions.headers, body: { visitorId: session.data.visitorId },
});
assert.equal(renewedWidget.data.visitorId, session.data.visitorId);
const unverified = await expect(widget + '/session', 201, {
  ...visitorOptions, body: { visitorId: session.data.visitorId },
});
assert.notEqual(unverified.data.visitorId, session.data.visitorId);
const visitors = await Promise.all(Array.from({ length: 31 }, () =>
  expect(widget + '/session', 201, visitorOptions)));
assert.equal(new Set(visitors.map((visitor) => visitor.data.visitorId)).size, 31);
for (let index = 0; index < 26; index++) await expect(widget + '/session', 201, visitorOptions);
await expect(widget + '/session', 429, visitorOptions);
const secondWidget = await expect('/channels', 201, {
  token: otherToken, method: 'POST', body: { type: 'web', name: 'Independent widget' },
});
await expect('/widget/' + secondWidget.data.external_id + '/session', 201, visitorOptions);
for (let index = 0; index < 600; index++) await expect(widget + '/config', 200, pollOptions);
for (let index = 0; index < 65; index++) await expect('/widget.js', 200, pollOptions);

for (let index = 0; index < 15; index++) {
  await expect('/auth/login', 200, { ip: '127.0.0.8', method: 'POST', body: auth });
}
const invalid = { ...auth, password: 'synthetic-incorrect-password' };
for (let index = 0; index < 10; index++) {
  await expect('/auth/login', 401, { ip: '127.0.0.8', method: 'POST', body: invalid });
}
for (let index = 0; index < 20; index++) {
  await expect('/auth/login', 401, { ip: '127.0.0.8', method: 'POST',
    body: { ...invalid, email: 'office-fixture-' + index + '@example.invalid' } });
}
await expect('/auth/login', 200, { ip: '127.0.0.8', method: 'POST', body: auth });
const ipLimit = await expect('/auth/login', 429, {
  ip: '127.0.0.8', method: 'POST', body: { ...invalid, email: 'office-boundary@example.invalid' },
});
await expect('/auth/login', 429, { ip: '127.0.0.8', method: 'POST', body: auth });
assert.match(ipLimit.headers['retry-after'], /^\d+$/);
for (let index = 0; index < 10; index++) {
  await expect('/auth/login', 401, { ip: '127.0.0.9', method: 'POST', body: invalid });
}
const accountLimit = await expect('/auth/login', 429, { ip: '127.0.0.9', method: 'POST', body: invalid });
assert.match(accountLimit.data.message, /Too many attempts/i);
await expect('/auth/login', 200, { ip: '127.0.0.9', method: 'POST', body: auth });
await expect('/auth/login', 401, { ip: '127.0.0.9', method: 'POST', body: invalid });

const newEmail = 'phase3-pre-registration@example.invalid';
for (let index = 0; index < 10; index++) {
  await expect('/auth/login', 401, { ip: '127.0.0.10', method: 'POST', body: { ...invalid, email: newEmail } });
}
await expect('/auth/register', 201, {
  ip: '127.0.0.11', method: 'POST', body: { ...signup, email: newEmail },
});
await expect('/auth/login', 401, { ip: '127.0.0.11', method: 'POST', body: { ...invalid, email: newEmail } });

const nat = { ip: '127.0.0.12', method: 'POST' };
const loginOnNat = await expect('/auth/login', 200, { ...nat, body: auth });
let refreshToken = loginOnNat.data.refreshToken;
for (let index = 0; index < 12; index++) {
  const refreshed = await expect('/auth/refresh', 200, { ...nat, body: { refreshToken } });
  refreshToken = refreshed.data.refreshToken;
}
for (let index = 12; index < 120; index++) {
  await expect('/auth/refresh', 401, { ...nat, body: { refreshToken: 'invalid-fixture-token' } });
}
await expect('/auth/refresh', 429, { ...nat, body: { refreshToken } });
await expect('/auth/register', 201, {
  ...nat, body: { ...signup, email: 'phase3-shared-nat@example.invalid' },
});
await expect('/auth/login', 200, { ...nat, body: auth });

const registerNat = { ...nat, ip: '127.0.0.13' };
for (let index = 0; index < 30; index++) {
  await expect('/auth/register', 409, { ...registerNat, body: signup });
}
await expect('/auth/register', 429, { ...registerNat, body: signup });
await expect('/auth/refresh', 200, { ...registerNat, body: { refreshToken } });
await expect('/auth/login', 200, { ...registerNat, body: auth });

const secondary = { ip: '127.0.0.14' };
for (let index = 0; index < 10; index++) {
  await expect('/auth/accept-invitation', 400, { ...secondary, method: 'POST', body: {} });
}
await expect('/auth/accept-invitation', 429, { ...secondary, method: 'POST', body: {} });
for (let index = 0; index < 12; index++) {
  await expect('/auth/me', 200, { ...secondary, token });
  await expect('/auth/logout', 204, { ...secondary, method: 'POST', body: { refreshToken: 'invalid-fixture-token' } });
  await expect('/auth/switch-tenant', 200, {
    ...secondary, method: 'POST', token, body: { tenantId: login.data.tenantId },
  });
}

console.log('PASS: independent per-IP buckets for login, refresh and registration');

console.log('PASS: auth IP and database lockout, cookie lifecycle and origin enforcement, widget throttles, and active channel uniqueness');
