import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTemplateDraft } from './template-draft';
const base = {
  name: 'order',
  language: 'en',
  category: 'UTILITY',
  body: 'Hello {{1}}',
  examples: ['Ada'],
};
test('draft authoring builds exact provider examples for text, media and dynamic URLs', () => {
  const d = parseTemplateDraft({
    ...base,
    header: {
      type: 'HEADER',
      format: 'TEXT',
      text: 'Order {{1}}',
      example: { header_text: ['123'] },
    },
    footer: 'Thank you',
    buttons: [
      {
        type: 'URL',
        text: 'View',
        url: 'https://example.test/{{1}}',
        example: ['https://example.test/123'],
      },
    ],
  });
  assert.deepEqual(d.components, [
    { type: 'HEADER', format: 'TEXT', text: 'Order {{1}}', example: { header_text: ['123'] } },
    { type: 'BODY', text: 'Hello {{1}}', example: { body_text: [['Ada']] } },
    { type: 'FOOTER', text: 'Thank you' },
    {
      type: 'BUTTONS',
      buttons: [
        {
          type: 'URL',
          text: 'View',
          url: 'https://example.test/{{1}}',
          example: ['https://example.test/123'],
        },
      ],
    },
  ]);
  for (const format of ['IMAGE', 'VIDEO', 'DOCUMENT']) {
    assert.equal(
      parseTemplateDraft({
        ...base,
        header: { type: 'HEADER', format, example: { header_handle: ['provider-upload-handle'] } },
      }).components[0].type,
      'HEADER',
    );
  }
});
test('draft authoring rejects missing/wrong samples, unsupported components and unsafe combinations', () => {
  for (const change of [
    { examples: [] },
    { body: 'Gap {{2}}' },
    { category: 'AUTHENTICATION' },
    { header: { type: 'HEADER', format: 'TEXT', text: 'Order {{1}}' } },
    { header: { type: 'HEADER', format: 'IMAGE' } },
    { footer: '{{1}}' },
    { buttons: [{ type: 'URL', text: 'View', url: 'https://example.test/{{1}}' }] },
    {
      buttons: [
        {
          type: 'URL',
          text: 'View',
          url: 'https://example.test/{{1}}',
          example: ['https://other.test/123'],
        },
      ],
    },
    {
      buttons: [
        { type: 'QUICK_REPLY', text: 'Yes' },
        { type: 'PHONE_NUMBER', text: 'Call', phone_number: '+1234567890' },
        { type: 'QUICK_REPLY', text: 'No' },
      ],
    },
    { buttons: [{ type: 'OTP', text: 'Copy' }] },
    { extra: 'silently stripped?' },
  ])
    assert.throws(() => parseTemplateDraft({ ...base, ...change }));
});

test('draft authoring permits grouped quick replies and call-to-action buttons in both orders', () => {
  const reply = { type: 'QUICK_REPLY', text: 'Confirm' };
  const phone = { type: 'PHONE_NUMBER', text: 'Call', phone_number: '+1234567890' };
  const url = { type: 'URL', text: 'View', url: 'https://example.test/order' };
  for (const buttons of [[reply, phone, url], [phone, url, reply]]) {
    assert.deepEqual(parseTemplateDraft({ ...base, buttons }).components.at(-1), { type: 'BUTTONS', buttons });
  }
  assert.throws(() => parseTemplateDraft({ ...base, buttons: [reply, url, reply] }));
  assert.throws(() => parseTemplateDraft({ ...base, buttons: [reply, phone, phone] }));
  assert.throws(() => parseTemplateDraft({ ...base, buttons: [reply, url, url, url] }));
});

test('authentication draft serializes Meta OTP components and rejects arbitrary content', () => {
  const draft = {
    name: 'verify',
    language: 'ar',
    category: 'AUTHENTICATION',
    authentication: { securityRecommendation: true, expirationMinutes: 5 },
  };
  const result = parseTemplateDraft(draft);
  assert.match(result.body, /\{\{1\}\}/);
  assert.deepEqual(result.components, [
    { type: 'BODY', add_security_recommendation: true },
    { type: 'FOOTER', code_expiration_minutes: 5 },
    { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'نسخ الرمز' }] },
  ]);
  assert.throws(() => parseTemplateDraft({ ...draft, body: 'custom body' }));
  assert.throws(() => parseTemplateDraft({
    ...draft, authentication: { ...draft.authentication, expirationMinutes: 91 },
  }));
});
