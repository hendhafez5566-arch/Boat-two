import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import console from 'node:console';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

export async function smoke(name, variables, checks) {
  const missing = variables.filter((name) => !process.env[name]?.trim());
  if (missing.length) {
    console.log(`SKIP ${name}: missing ${missing.join(', ')}`);
    return;
  }
  try {
    await checks((label, evidence = '') => console.log(`PASS ${name} ${label}${evidence ? ' ' + evidence : ''}`));
  } catch (error) {
    console.log(`FAIL ${name}: ${error.message}`);
    process.exitCode = 1;
  }
}

export async function json(url, { method = 'GET', token, body, headers } = {}) {
  const response = await globalThis.fetch(url, {
    method, redirect: 'error', signal: globalThis.AbortSignal.timeout(15_000),
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${new globalThis.URL(url).pathname} returned HTTP ${response.status}`);
  return response.json();
}

export function liveApi() {
  const endpoint = new globalThis.URL(process.env.LIVE_API_URL);
  assert.equal(endpoint.protocol, 'https:', 'LIVE_API_URL must use HTTPS');
  return (path, options) => json(new globalThis.URL(path, endpoint), options);
}

export function testingEnabled() {
  assert.equal(process.env.LIVE_SMOKE_TEST_TARGET, 'yes', 'Set LIVE_SMOKE_TEST_TARGET=yes only on a dedicated test deployment');
}

export async function testTenant(api, purpose) {
  testingEnabled();
  const id = randomUUID();
  return api('/auth/register', { method: 'POST', body: {
    email: `launch-${purpose}-${id}@example.com`, fullName: 'Launch smoke',
    workspaceName: `Launch ${purpose} ${id}`, password: randomUUID() + randomUUID(),
  } });
}

export async function poll(label, attempt, timeoutMs = 120_000, intervalMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await attempt();
    if (result) return result;
    await delay(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
