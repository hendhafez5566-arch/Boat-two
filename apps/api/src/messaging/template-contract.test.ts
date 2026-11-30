import test from 'node:test';
import assert from 'node:assert/strict';
import { supportedTemplate, validateTemplateParameters, variableCount } from './template-contract';
import { contentSchema } from './message-content';
import { WhatsAppAdapter } from './adapters/whatsapp.adapter';
const definition = {
  body: 'Hello {{1}}',
  category: 'MARKETING',
  components: [
    { type: 'HEADER', format: 'DOCUMENT' },
    { type: 'BODY', text: 'Hello {{1}}' },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'PHONE_NUMBER', text: 'Call', phone_number: '+1234567890' },
        { type: 'URL', text: 'View', url: 'https://example.test/order/{{1}}' },
        { type: 'QUICK_REPLY', text: 'Confirm' },
      ],
    },
  ],
};
const value = {
  name: 'receipt',
  language: 'en',
  bodyParams: ['Ada'],
  header: {
    type: 'document' as const,
    url: 'https://example.test/report.pdf',
    filename: 'report.pdf',
  },
  buttonParams: [
    { index: 1, type: 'url' as const, value: 'order-12' },
    { index: 2, type: 'quick_reply' as const, value: 'confirm-12' },
  ],
};
test('supported structures reject malformed authentication, unknown variants, gaps and duplicate component types', () => {
  assert.equal(supportedTemplate('MARKETING', definition.components), true);
  assert.equal(supportedTemplate('AUTHENTICATION', definition.components), false);
  for (const extra of [
    { type: 'CAROUSEL' },
    { type: 'HEADER', format: 'LOCATION' },
    { type: 'BUTTONS', buttons: [{ type: 'OTP', text: 'Copy' }] },
  ])
    assert.equal(supportedTemplate('UTILITY', [{ type: 'BODY', text: 'Hi' }, extra]), false);
  assert.equal(variableCount('Hi {{2}}'), -1);
  assert.equal(variableCount('Hi {{1}} {{1}}'), 1);
  assert.equal(
    supportedTemplate('UTILITY', [
      { type: 'BODY', text: 'Hi' },
      { type: 'BODY', text: 'Hi' },
    ]),
    false,
  );
});
test('approved header/button definition requires exact types, indices and nonempty values', () => {
  validateTemplateParameters(definition, value);
  for (const changes of [
    { header: undefined },
    { header: { type: 'image', url: 'https://example.test/x.png' } },
    { buttonParams: [] },
    {
      buttonParams: [
        { index: 0, type: 'url', value: 'x' },
        { index: 2, type: 'quick_reply', value: 'x' },
      ],
    },
    { bodyParams: [' '] },
    { bodyParams: ['a', 'b'] },
  ])
    assert.throws(() =>
      validateTemplateParameters(definition, { ...value, ...changes } as typeof value),
    );
  assert.throws(() =>
    validateTemplateParameters(definition, {
      ...value,
      buttonParams: [value.buttonParams[0], value.buttonParams[0]],
    }),
  );
});
test('text and static headers preserve BODY-only compatibility without accepting extra inputs', () => {
  validateTemplateParameters({ body: 'Hello' }, { name: 'hello', language: 'en', bodyParams: [] });
  assert.throws(() => validateTemplateParameters({ body: 'Hello' }, { ...value, bodyParams: [] }));
  const d = {
    body: 'Hi',
    components: [
      { type: 'BODY', text: 'Hi' },
      { type: 'HEADER', format: 'TEXT', text: 'Order {{1}}' },
    ],
  };
  validateTemplateParameters(d, {
    name: 'hi',
    language: 'en',
    bodyParams: [],
    header: { type: 'text', text: '12' },
  });
  assert.throws(() =>
    validateTemplateParameters(d, { name: 'hi', language: 'en', bodyParams: [] }),
  );
});
test('media headers reject private URLs, credentials and filename misuse; schemas reject unknown fields', () => {
  for (const url of [
    'http://example.test/a',
    'https://127.0.0.1/a',
    'https://[::1]/a',
    'https://localhost/a',
    'https://user:pass@example.test/a',
  ])
    assert.throws(() =>
      validateTemplateParameters(definition, { ...value, header: { ...value.header, url } }),
    );
  assert.equal(
    contentSchema.safeParse({ template: { ...value, unexpected: 'discard?' } }).success,
    false,
  );
  assert.equal(
    contentSchema.safeParse({
      template: { ...value, header: { type: 'text', url: 'https://example.test' } },
    }).success,
    false,
  );
});
test('WhatsApp adapter emits exact header/body/indexed button contract without static button parameters', async () => {
  const before = globalThis.fetch;
  let captured: unknown;
  globalThis.fetch = async (_url, init) => {
    captured = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ messages: [{ id: 'local-template' }] }), { status: 200 });
  };
  try {
    await new WhatsAppAdapter().send({ accessToken: 'local', phoneNumberId: 'local' }, '123', {
      template: value,
    });
    assert.deepEqual((captured as { template: unknown }).template, {
      name: 'receipt',
      language: { code: 'en' },
      components: [
        {
          type: 'header',
          parameters: [
            {
              type: 'document',
              document: { link: 'https://example.test/report.pdf', filename: 'report.pdf' },
            },
          ],
        },
        { type: 'body', parameters: [{ type: 'text', text: 'Ada' }] },
        {
          type: 'button',
          sub_type: 'url',
          index: '1',
          parameters: [{ type: 'text', text: 'order-12' }],
        },
        {
          type: 'button',
          sub_type: 'quick_reply',
          index: '2',
          parameters: [{ type: 'payload', payload: 'confirm-12' }],
        },
      ],
    });
  } finally {
    globalThis.fetch = before;
  }
});

test('catalog templates require one marketing catalog button and serialize its thumbnail action', async (t) => {
  const { parseTemplateDraft } = await import('./template-draft');
  const input = {
    name: 'catalog_offer',
    language: 'en',
    category: 'MARKETING',
    body: 'Browse our current offers.',
    buttons: [{ type: 'CATALOG', text: 'View catalog' }],
  };
  const draft = parseTemplateDraft(input);
  assert.equal(supportedTemplate(draft.category, draft.components), true);
  assert.throws(() => parseTemplateDraft({ ...input, category: 'UTILITY' }));
  assert.throws(() => parseTemplateDraft({ ...input, buttons: [...input.buttons, { type: 'QUICK_REPLY', text: 'Reply' }] }));
  const params = { name: input.name, language: input.language, bodyParams: [] };
  assert.throws(() => validateTemplateParameters(draft, params));
  const template = contentSchema.parse({
    template: { ...params, buttonParams: [{ index: 0, type: 'catalog', value: 'merchant-sku' }] },
  }).template!;
  validateTemplateParameters(draft, template);
  let components: unknown;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    components = JSON.parse(String(init.body)).template.components;
    return Response.json({ messages: [{ id: 'local-catalog-template' }] });
  });
  await new WhatsAppAdapter().send({ accessToken: 'local', phoneNumberId: 'local' }, '123', { template });
  assert.deepEqual(components, [{
    type: 'button', sub_type: 'CATALOG', index: '0',
    parameters: [{ type: 'action', action: { thumbnail_product_retailer_id: 'merchant-sku' } }],
  }]);
});

test('approved authentication templates accept exactly one code and no arbitrary button parameters', () => {
  const definition = {
    category: 'AUTHENTICATION',
    body: '{{1}} is your verification code.',
    components: [
      { type: 'BODY', text: '{{1}} is your verification code.' },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
    ],
  };
  const params = { name: 'verify', language: 'en', bodyParams: ['001243'] };
  assert.equal(supportedTemplate(definition.category, definition.components), true);
  validateTemplateParameters(definition, params);
  for (const code of ['', 'a b', '1234567890123456'])
    assert.throws(() => validateTemplateParameters(definition, { ...params, bodyParams: [code] }));
  assert.throws(() => validateTemplateParameters(definition, {
    ...params, buttonParams: [{ index: 0, type: 'url', value: 'different' }],
  }));
});

test('multi-product templates validate sections and send the catalog IDs to Meta', async (t) => {
  const { parseTemplateDraft } = await import('./template-draft');
  const input = {
    name: 'product_selection',
    language: 'en',
    category: 'MARKETING',
    body: 'Browse our current selection.',
    header: { type: 'HEADER', format: 'TEXT', text: 'Product selection' },
    buttons: [{ type: 'MPM', text: 'View products' }],
  };
  const draft = parseTemplateDraft(input);
  assert.throws(() => parseTemplateDraft({ ...input, header: undefined }));
  assert.throws(() => parseTemplateDraft({ ...input, category: 'UTILITY' }));
  const template = {
    name: input.name, language: input.language, bodyParams: [],
    products: { thumbnail: 'cover', sections: [{ title: 'Popular', retailerIds: ['one', 'two'] }] },
  };
  validateTemplateParameters(draft, template);
  assert.throws(() => validateTemplateParameters(draft, { ...template, products: undefined }));
  assert.throws(() => validateTemplateParameters(draft, {
    ...template, products: { ...template.products, sections: [{ title: 'Popular', retailerIds: ['one', 'one'] }] },
  }));
  let components: unknown;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    components = JSON.parse(String(init.body)).template.components;
    return Response.json({ messages: [{ id: 'local-mpm-template' }] });
  });
  await new WhatsAppAdapter().send({ accessToken: 'local', phoneNumberId: 'local' }, '123', { template });
  assert.deepEqual(components, [{
    type: 'button', sub_type: 'mpm', index: '0',
    parameters: [{ type: 'action', action: {
      thumbnail_product_retailer_id: 'cover',
      sections: [{ title: 'Popular', product_items: [{ product_retailer_id: 'one' }, { product_retailer_id: 'two' }] }],
    } }],
  }]);
});

test('product carousels use paired SPM cards at creation and ordered catalog products at send time', async (t) => {
  const { parseTemplateDraft } = await import('./template-draft');
  const input = {
    name: 'product_cards', language: 'en', category: 'MARKETING',
    body: 'See our new products.', productCarousel: true,
  };
  const draft = parseTemplateDraft(input);
  assert.throws(() => parseTemplateDraft({ ...input, category: 'UTILITY' }));
  assert.throws(() => parseTemplateDraft({ ...input, footer: 'Extra data' }));
  const cards = draft.components.find(component => component.type === 'CAROUSEL');
  assert.deepEqual(cards, {
    type: 'CAROUSEL',
    cards: [0, 1].map(() => ({
      components: [
        { type: 'HEADER', format: 'PRODUCT' },
        { type: 'BUTTONS', buttons: [{ type: 'SPM', text: 'View' }] },
      ],
    })),
  });
  const template = {
    name: input.name, language: input.language, bodyParams: [],
    productCarousel: { catalogId: '1234', retailerIds: ['one', 'two'] },
  };
  validateTemplateParameters(draft, template);
  assert.throws(() => validateTemplateParameters(draft, { ...template, productCarousel: undefined }));
  assert.throws(() => validateTemplateParameters(draft, {
    ...template, productCarousel: { ...template.productCarousel, retailerIds: ['one', 'one'] },
  }));
  let components: unknown;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    components = JSON.parse(String(init.body)).template.components;
    return Response.json({ messages: [{ id: 'local-carousel-template' }] });
  });
  await new WhatsAppAdapter().send({ accessToken: 'local', phoneNumberId: 'local' }, '123', { template });
  assert.deepEqual(components, [{
    type: 'carousel',
    cards: ['one', 'two'].map((id, index) => ({
      card_index: index,
      components: [{ type: 'header', parameters: [{
        type: 'product', product: { catalog_id: '1234', product_retailer_id: id },
      }] }],
    })),
  }]);
});

test('media carousels require matched formats and send one public URL per approved card', async (t) => {
  const { parseTemplateDraft } = await import('./template-draft');
  const cards = ['one', 'two'].map(id => ({
    handle: 'provider-handle-' + id, body: 'Offer ' + id, label: 'View offer',
    url: 'https://example.org/offers/' + id,
  }));
  const input = {
    name: 'image_cards', language: 'en', category: 'MARKETING', body: 'Our offers.',
    mediaCarousel: { format: 'IMAGE', cards },
  };
  const draft = parseTemplateDraft(input);
  assert.throws(() => parseTemplateDraft({ ...input, mediaCarousel: { ...input.mediaCarousel, cards: [cards[0]] } }));
  assert.throws(() => parseTemplateDraft({ ...input, mediaCarousel: {
    ...input.mediaCarousel, cards: [cards[0], { ...cards[1], url: 'https://example.org/{{1}}' }],
  } }));
  const urls = ['https://example.org/one.png', 'https://example.org/two.png'];
  const template = contentSchema.parse({
    template: { name: input.name, language: input.language, mediaCarousel: { format: 'IMAGE', urls } },
  }).template!;
  validateTemplateParameters(draft, template);
  for (const mediaCarousel of [
    { format: 'VIDEO' as const, urls },
    { format: 'IMAGE' as const, urls: [urls[0]] },
    { format: 'IMAGE' as const, urls: [urls[0], 'https://127.0.0.1/image'] },
  ]) assert.throws(() => validateTemplateParameters(draft, { ...template, mediaCarousel }));
  let components: unknown;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    components = JSON.parse(String(init.body)).template.components;
    return Response.json({ messages: [{ id: 'local-media-carousel' }] });
  });
  await new WhatsAppAdapter().send({ accessToken: 'local', phoneNumberId: 'local' }, '123', { template });
  assert.deepEqual(components, [{
    type: 'carousel',
    cards: urls.map((link, index) => ({
      card_index: index,
      components: [{ type: 'header', parameters: [{ type: 'image', image: { link } }] }],
    })),
  }]);
});
