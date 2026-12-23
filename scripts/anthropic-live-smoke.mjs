import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import process from 'node:process';
import { liveApi, poll, smoke, testTenant } from './live-smoke-support.mjs';

await smoke('Anthropic provider', ['ANTHROPIC_API_KEY'], async (pass) => {
  const require = createRequire(import.meta.url);
  const { AnthropicProvider } = require('../apps/api/dist/ai/providers/anthropic.js');
  const provider = new AnthropicProvider(process.env.ANTHROPIC_API_KEY, process.env.AI_MODEL || 'claude-haiku-5-5');
  const request = {
    system: 'Respond succinctly.',
    messages: [{ role: 'user', content: 'Reply with the word OK.' }],
    maxTokens: 8, temperature: 0,
  };
  assert.ok(await provider.countInputTokens(request) > 0, 'Token count was empty');
  pass('token count');
  const reply = await provider.chat(request);
  assert.ok(reply.text.trim().length > 0 && reply.inputTokens > 0 && reply.outputTokens > 0 && reply.outputTokens <= 8,
    'Generation did not produce text within the token budget');
  pass('generation within eight tokens');
});

await smoke('Anthropic widget round trip', ['LIVE_API_URL', 'LIVE_SMOKE_TEST_TARGET'], async (pass) => {
  const api = liveApi();
  const { accessToken: token, tenantId } = await testTenant(api, 'ai');
  const status = await api('/ai/status', { token });
  assert.ok(status.llmConfigured && status.embeddingsConfigured, 'Configure generation and embeddings on the test deployment');
  assert.equal(status.maxOutputTokens, 8, 'Set AI_MAX_OUTPUT_TOKENS=8 on the test deployment');
  pass('registered test tenant', tenantId);
  await api('/ai/settings', { method: 'PUT', token, body: {
    enabled: true, auto_reply: true, temperature: 0, handoff_enabled: false, instructions: 'Answer with the verification word from the knowledge source only.',
  } });
  const word = randomUUID().slice(0, 6);
  const source = await api('/ai/knowledge', { method: 'POST', token, body: {
    type: 'text', title: 'Launch verification', content: 'The verification word for the launch test is ' + word + '.',
  } });
  assert.ok(source.id, 'Knowledge source was not created');
  await poll('knowledge source indexing', async () => {
    const indexed = await api('/ai/knowledge/' + source.id, { token });
    if (indexed.status === 'failed') throw new Error('The test deployment could not index the knowledge source');
    return indexed.status === 'ready' && indexed.chunk_count > 0;
  });
  pass('AI enabled and knowledge source indexed');
  const before = await api('/ai/usage', { token });
  const { external_id: key } = await api('/channels', { method: 'POST', token, body: { type: 'web', name: 'Launch test' } });
  assert.ok(key, 'Widget channel has no public key');
  const origin = new globalThis.URL(process.env.LIVE_API_URL).origin;
  const { visitorId, token: visitorToken } = await api(`/widget/${key}/session`, { method: 'POST', body: {}, headers: { origin } });
  const headers = { origin, 'x-visitor-token': visitorToken };
  const url = `/widget/${key}/messages?visitorId=${encodeURIComponent(visitorId)}`;
  await api(url, { method: 'POST', headers, body: { clientMsgId: randomUUID(), text: 'What is the verification word for the launch test?' } });
  const reply = await poll('grounded widget reply', async () => (await api(url, { headers })).messages.find(
    (item) => item.senderType === 'bot' && item.content?.text?.toLowerCase().includes(word),
  ));
  pass('widget received grounded reply', reply.id);
  const after = await api('/ai/usage', { token });
  assert.equal(after.period, before.period, 'The UTC month changed during the test');
  assert.equal(after.daily.replies, before.daily.replies + 1, 'Exactly one reservation must be completed');
  assert.equal(after.daily.pending, before.daily.pending, 'No reservation should remain pending');
  pass('one AI reservation created and consumed');
  assert.equal(after.replies, before.replies + 1, 'Monthly billed replies did not increase by exactly one');
  const billedOutput = after.outputTokens - before.outputTokens;
  assert.ok(billedOutput > 0 && billedOutput <= 8, 'Billed output exceeded eight tokens or was absent');
  pass('monthly usage increased by one reply, within eight output tokens');
});
