import assert from 'node:assert/strict';
import { api, apiBlob } from '../apps/web/lib/api.ts';

const originalFetch = globalThis.fetch;
globalThis.fetch = async () => globalThis.Response.json({ message: 'Too many requests' }, { status: 429 });
try {
  const retry = /استنى شوية وحاول مرة تانية/;
  await assert.rejects(api('/auth/login', { method: 'POST', body: '{}' }), retry);
  await assert.rejects(api('/inbox/settings'), retry);
  await assert.rejects(apiBlob('/export/messages.csv'), retry);
} finally {
  globalThis.fetch = originalFetch;
}
