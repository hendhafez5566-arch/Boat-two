import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentSchema, messageTypeOf, validateOutbound } from './message-content';
import { WhatsAppAdapter } from './adapters/whatsapp.adapter';
import { GraphSendError } from './adapters/adapter';

const template = { name: 'fixture', language: 'ar', parameters: [{ type: 'text' as const, text: 'عميل' }] };

test('template content survives validation and cannot be combined with text or media', () => {
  const valid = contentSchema.parse({ template });
  assert.deepEqual(valid, { template });
  assert.equal(messageTypeOf(valid), 'template');
  assert.doesNotThrow(() => validateOutbound(valid));
  assert.equal(contentSchema.safeParse({ template, text: 'Other content' }).success, false);
  assert.throws(() => validateOutbound({ template, media: { kind: 'image', url: 'https://example.invalid/image' } }));
});

test('WhatsApp builds the provider template payload and retains Meta error codes', async () => {
  const original = globalThis.fetch;
  let payload: unknown;
  globalThis.fetch = async (_request, options) => {
    payload = JSON.parse(String(options?.body));
    return Response.json({ messages: [{ id: 'fixture-id' }] });
  };
  try {
    const adapter = new WhatsAppAdapter();
    const credentials = { accessToken: 'fixture', phoneNumberId: '42' };
    assert.equal((await adapter.send(credentials, '991', { template }, 'callback-key')).externalId, 'fixture-id');
    assert.deepEqual(payload, {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: '991', type: 'template',
      biz_opaque_callback_data: 'callback-key', template: {
        name: 'fixture', language: { code: 'ar' }, components: [{ type: 'body', parameters: template.parameters }],
      },
    });
    globalThis.fetch = async () => Response.json({ error: { code: 131047, message: 'Expired' } }, { status: 400 });
    await assert.rejects(adapter.send(credentials, '991', { text: 'hello' }, 'key'),
      (error) => error instanceof GraphSendError && error.code === 131047);
  } finally { globalThis.fetch = original; }
});
