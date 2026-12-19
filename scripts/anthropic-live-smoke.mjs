import console from 'node:console';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';

const key = process.env.ANTHROPIC_API_KEY?.trim();
if (!key) {
  console.log('SKIP Anthropic live smoke: ANTHROPIC_API_KEY is absent');
} else {
  const require = createRequire(import.meta.url);
  const { AnthropicProvider } = require('../apps/api/dist/ai/providers/anthropic.js');
  const provider = new AnthropicProvider(key, process.env.AI_MODEL || 'claude-haiku-5-5');
  const request = {
    system: 'Respond succinctly.',
    messages: [{ role: 'user', content: 'Reply with the word OK.' }],
    maxTokens: 8,
    temperature: 0,
  };
  try {
    assert.ok(await provider.countInputTokens(request) > 0);
    const reply = await provider.chat(request);
    assert.ok(reply.text.trim().length > 0);
    assert.ok(Number.isSafeInteger(reply.inputTokens) && reply.inputTokens > 0);
    assert.ok(Number.isSafeInteger(reply.outputTokens) && reply.outputTokens > 0 && reply.outputTokens <= request.maxTokens);
    console.log('PASS Anthropic live count and generation');
  } catch {
    console.error('FAIL Anthropic live count or generation. Verify model availability and credentials.');
    process.exitCode = 1;
  }
}
